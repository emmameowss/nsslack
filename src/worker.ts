import { UNLINKED, hasStatus, idOf, lastOf, waitingExpired, type Exclusive } from './links.js';
import { SlackRateLimited, SlackTokenRevoked } from './slack.js';
import { STATUS_TTL_MS, isEmpty, isOurs, planUpdate } from './status.js';
import type { Link, Links, NintendoApi, Presence, SlackApi, Store, Worker } from './types.js';

const MINUTE = 60_000;
const MAX_BACKOFF = 15 * MINUTE;
const ALERT_AFTER = 10 * MINUTE;
const MISSES_TO_UNLINK = 3;

interface WorkerDeps {
  store: Store;
  slack: SlackApi;
  nintendo: NintendoApi;
  links: Pick<Links, 'endStatus'>;
  exclusive: Exclusive;
  alert: (message: string) => Promise<void>;
  now: () => number;
}

// Names only: messages can include personal details.
const log = (what: string, err: unknown) => console.error(`${what}:`, err instanceof Error ? err.name : 'unknown');

export function createWorker({ store, slack, nintendo, links, exclusive, alert, now }: WorkerDeps): Worker {
  let lastSuccessAt: number | null = null;
  let failingSince: number | null = null;
  let failures = 0;
  let retryAt = 0;
  let alerted = false;
  const misses = new Map<string, number>();
  const notBefore = new Map<string, number>();
  const accepting = new Set<string>();

  async function sendAlert(message: string): Promise<boolean> {
    try {
      await alert(message);
      return true;
    } catch (err) {
      log('Alert failed', err);
      return false;
    }
  }

  async function updateStatus(link: Link, presence: Presence) {
    const plan = planUpdate(presence, {
      requested: link.lastRequested, expiresAt: link.lastExpiresAt, saved: link.savedText !== null,
    }, now());
    if (plan.kind === 'none') return;
    if (plan.kind === 'clear') return links.endStatus(link);

    // Save theirs first, so a crash can't lose it.
    const current = await slack.getStatus(link.slackToken);
    const last = lastOf(link);
    if (!isEmpty(current) && !isOurs(current, last)) {
      store.updateLink(link, { savedText: current.text, savedEmoji: current.emoji, savedExpiresAt: current.expiresAt });
    } else if (isEmpty(current) && !last) {
      store.updateLink(link, { savedText: null, savedEmoji: null, savedExpiresAt: null });
    }
    const expiresAt = now() + STATUS_TTL_MS;
    const stored = await slack.setStatus(link.slackToken, plan.text, expiresAt);
    store.updateLink(link, {
      lastRequested: plan.text, lastText: stored.text, lastEmoji: stored.emoji, lastExpiresAt: expiresAt,
    });
  }

  async function handleMissing(link: Link) {
    const id = idOf(link);
    const count = (misses.get(id) ?? 0) + 1;
    misses.set(id, count);
    if (count < MISSES_TO_UNLINK) return;
    await links.endStatus(link);
    misses.delete(id);
    store.updateLink(link, UNLINKED);
  }

  /** One person's problem shouldn't stop the rest. */
  async function forLink(link: Link, work: () => Promise<void>) {
    const id = idOf(link);
    if ((notBefore.get(id) ?? 0) > now()) return;
    notBefore.delete(id);
    try {
      await work();
    } catch (err) {
      if (err instanceof SlackRateLimited) {
        notBefore.set(id, now() + err.retryAfterMs);
      } else if (err instanceof SlackTokenRevoked) {
        store.deleteLink(link);
        if (link.nsaId) await nintendo.removeFriend(link.nsaId).catch((e) => log('Unfriend failed', e));
      } else {
        log('Status update failed', err);
      }
    }
  }

  const updateLink = (link: Link, friends: Map<string, Presence>) => forLink(link, async () => {
    const presence = friends.get(link.nsaId ?? '');
    if (!presence) return handleMissing(link);
    misses.delete(idOf(link));
    if (link.state === 'connected') await updateStatus(link, presence);
    else if (hasStatus(link)) await links.endStatus(link);
  });

  /** In an outage ours runs out, so give theirs back. */
  async function restoreExpired() {
    for (const link of store.listLinks()) {
      const expired = link.lastExpiresAt !== null && link.lastExpiresAt <= now();
      if (expired && link.savedText !== null) await forLink(link, () => links.endStatus(link));
    }
  }

  const connect = (link: Link) => {
    accepting.delete(link.nsaId!);
    store.updateLink(link, { state: 'connected', waitingSince: null });
  };

  async function acceptRequests(waiting: Link[]) {
    if (!waiting.length) return;
    try {
      const requests = await nintendo.listRequests();
      for (const link of waiting) {
        // Nintendo's times may be whole seconds.
        const since = Math.floor(link.waitingSince! / 1000) * 1000;
        const request = requests.find((r) => r.nsaId === link.nsaId && r.createdAt >= since);
        if (!request) continue;
        accepting.add(request.nsaId);
        await nintendo.accept(request.id);
        connect(link);
      }
    } catch (err) {
      log('Friend requests failed', err);
    }
  }

  async function tick() {
    const start = now();
    if (failingSince !== null && !alerted && start - failingSince >= ALERT_AFTER) {
      alerted = await sendAlert("nsslack can't reach Nintendo. Statuses are paused until it's back.");
    }
    if (start < retryAt) return restoreExpired();

    for (const link of store.listLinks()) if (waitingExpired(link, start)) store.updateLink(link, UNLINKED);

    let friends: Map<string, Presence>;
    try {
      friends = new Map((await nintendo.listFriends()).map((f) => [f.nsaId, f.presence]));
    } catch (err) {
      log('Nintendo check failed', err);
      failures++;
      failingSince ??= start;
      retryAt = start + Math.min(MINUTE * 2 ** (failures - 1), MAX_BACKOFF);
      return restoreExpired();
    }
    lastSuccessAt = now();
    failures = 0;
    failingSince = null;
    if (alerted) {
      await sendAlert('nsslack can reach Nintendo again.');
      alerted = false;
    }

    const all = store.listLinks();
    for (const link of all) if (link.state === 'connected' || link.state === 'paused') await updateLink(link, friends);

    const waiting = all.filter((link) => link.state === 'waiting');
    // Accepted earlier, but the reply got lost.
    for (const link of waiting) if (accepting.has(link.nsaId!) && friends.has(link.nsaId!)) connect(link);
    await acceptRequests(waiting.filter((link) => store.getLink(link)?.state === 'waiting'));
  }

  return { tick: () => exclusive(tick), health: () => ({ lastSuccessAt }) };
}
