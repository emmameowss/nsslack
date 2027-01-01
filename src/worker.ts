import { UNLINKED, hasStatus, idOf, isFromUs, waitingExpired, type Lock } from './links.js';
import { planSession } from './sessions.js';
import { SlackBadEmoji, SlackRateLimited, SlackTokenRevoked } from './slack.js';
import { EMOJI, STATUS_TTL_MS, isEmpty, planUpdate } from './status.js';
import type { FriendRequest, Link, Links, NintendoApi, Presence, SlackApi, SlackStatus, Store, Worker } from './types.js';

const MINUTE = 60_000;
const MAX_BACKOFF = 15 * MINUTE;
const ALERT_AFTER = 10 * MINUTE;
const QUICK_FOR = 10 * MINUTE;
const QUICK_PAUSE = 5 * MINUTE;
const MISSES_TO_UNLINK = 3;
const MAX_OFFLINE = 3;
const NAMES_PER_TICK = 5;
const NAME_RETRY = 60 * MINUTE;

interface WorkerDeps {
  store: Store;
  slack: SlackApi;
  nintendo: NintendoApi;
  links: Pick<Links, 'endStatus'>;
  lock: Lock;
  alert: (message: string) => Promise<void>;
  now: () => number;
}

// Name and status only: messages can include personal details.
function reasonOf(err: unknown): string {
  if (!(err instanceof Error)) return 'unknown';
  const { status } = err as { status?: unknown };
  return typeof status === 'number' ? `${err.name} ${status}` : err.name;
}
const log = (what: string, err: unknown) => console.error(`${what}:`, reasonOf(err));

const isOffline = (err: unknown) => err instanceof TypeError || (err as Error | null)?.name === 'TimeoutError';

export function createWorker({ store, slack, nintendo, links, lock, alert, now }: WorkerDeps): Worker {
  let lastSuccessAt: number | null = null;
  let failingSince: number | null = null;
  let failures = 0;
  let retryAt = 0;
  let alerted = false;
  let quickPausedUntil = 0;
  const misses = new Map<string, number>();
  let slackPausedUntil = 0;
  let offline = 0;
  let reason = '';
  let failing = 0;
  let failedUpdates = 0;
  const accepting = new Set<string>();
  /** When we last recorded each person's play. */
  const checkedAt = new Map<string, number>();
  /** When we last asked Slack for each missing name. */
  const nameAskedAt = new Map<string, number>();

  async function sendAlert(message: string): Promise<boolean> {
    try {
      await alert(message);
      return true;
    } catch (err) {
      log('Alert failed', err);
      return false;
    }
  }

  function saveName(link: Link, { name, avatarUrl }: SlackStatus) {
    if (name) store.updateLink(link, { slackName: name, slackAvatarUrl: avatarUrl ?? null });
  }

  async function updateStatus(link: Link, presence: Presence) {
    const choice = presence.playing ? store.getEmojis(link).get(presence.gameId) : undefined;
    // Best first, in case Slack doesn't have one.
    const options = [EMOJI];
    if (link.defaultEmoji && !link.defaultEmojiRejected) options.unshift(link.defaultEmoji);
    if (choice && !choice.rejected) options.unshift(choice.emoji);
    const emoji = options[0]!;
    const plan = planUpdate(presence, emoji, {
      requested: link.lastRequested, emoji: link.lastRequestedEmoji, expiresAt: link.lastExpiresAt, saved: hasStatus(link),
    }, now(), link.wording ?? undefined);
    if (plan.kind === 'none') return;
    if (plan.kind === 'clear') return links.endStatus(link);

    // Save theirs first, so a crash can't lose it.
    const current = await slack.getStatus(link.slackToken);
    const ours = !isEmpty(current) && isFromUs(store, link, current);
    if (!isEmpty(current) && !ours) {
      store.updateLink(link, { savedText: current.text, savedEmoji: current.emoji, savedExpiresAt: current.expiresAt });
    } else if (isEmpty(current) && link.lastRequested === null) {
      store.updateLink(link, { savedText: null, savedEmoji: null, savedExpiresAt: null });
    }
    saveName(link, current);
    const expiresAt = now() + STATUS_TTL_MS;
    // In case the reply gets lost, remember there's something to clear.
    store.updateLink(link, {
      lastTried: plan.text,
      ...(link.lastText === null && { lastText: plan.text, lastEmoji: emoji, lastExpiresAt: expiresAt }),
      ...(ours && { lastText: current.text, lastEmoji: current.emoji }),
    });
    let used = emoji;
    let stored: SlackStatus | undefined;
    for (const option of options) {
      try {
        stored = await slack.setStatus(link.slackToken, plan.text, option);
        used = option;
        break;
      } catch (err) {
        if (!(err instanceof SlackBadEmoji) || !presence.playing || option === EMOJI) throw err;
        store.rejectEmoji(link, presence.gameId, option);
        // They may have just picked another.
        if (store.getLink(link)?.defaultEmoji === option) store.updateLink(link, { defaultEmojiRejected: true });
      }
    }
    if (!stored) return;
    let { emojiUrl } = stored;
    if (used !== EMOJI && !emojiUrl) emojiUrl = (await slack.getStatus(link.slackToken).catch(() => null))?.emojiUrl;
    store.updateLink(link, {
      lastRequested: plan.text, lastRequestedEmoji: used, lastEmojiUrl: emojiUrl ?? null,
      lastGameId: presence.playing ? presence.gameId : null,
      lastGameName: presence.playing ? presence.game : null, lastGameIconUrl: presence.playing ? presence.iconUrl : null,
      lastText: stored.text, lastEmoji: stored.emoji, lastExpiresAt: expiresAt, lastStatusAt: now(),
    });
  }

  function recordPlay(link: Link, presence: Presence, at: number) {
    const id = idOf(link);
    if (presence.playing && store.getHidden(link).has(presence.gameId)) {
      store.endSession(link, at);
      checkedAt.delete(id);
      return;
    }
    if (presence.playing) {
      const { gameId, game, iconUrl, totalMinutes, firstPlayedAt } = presence;
      store.saveGame({ id: gameId, name: game, iconUrl }, at);
      store.saveTotal(link, gameId, { minutes: totalMinutes ?? null, firstPlayedAt: firstPlayedAt ?? null });
    }
    const latest = store.latestSession(link);
    const { update, start } = planSession(latest, presence, at, checkedAt.get(id) ?? null);
    if (latest && update) store.updateSession(latest.id, update);
    if (start) store.startSession(link, start);
    checkedAt.set(id, at);
  }

  /** Doesn't touch Slack, so its problems can't lose history. */
  function record(friends: Map<string, Presence>, at: number) {
    for (const link of store.listLinks()) {
      if (link.state !== 'connected') {
        checkedAt.delete(idOf(link));
        continue;
      }
      const presence = friends.get(link.nsaId ?? '');
      if (!presence) continue;
      try {
        recordPlay(link, presence, at);
      } catch (err) {
        log('Recording play failed', err);
      }
    }
  }

  async function handleMissing(link: Link) {
    const id = idOf(link);
    const count = (misses.get(id) ?? 0) + 1;
    misses.set(id, count);
    if (count < MISSES_TO_UNLINK) return;
    await links.endStatus(link);
    misses.delete(id);
    store.updateLink(link, UNLINKED);
    store.endSession(link, now());
  }

  /** One person's problem shouldn't stop the rest. Work gets their latest link. */
  const forLink = (key: Link, work: (link: Link) => Promise<void>) => lock(key, async () => {
    const link = store.getLink(key);
    if (!link || slackPausedUntil > now() || offline >= MAX_OFFLINE) return;
    try {
      await work(link);
      offline = 0;
    } catch (err) {
      if (err instanceof SlackRateLimited) {
        slackPausedUntil = now() + err.retryAfterMs;
      } else if (err instanceof SlackTokenRevoked) {
        // They may have just signed in again.
        if (store.getLink(link)?.slackToken !== link.slackToken) return;
        store.deleteLink(link);
        if (link.nsaId) await nintendo.removeFriend(link.nsaId).catch((e) => log('Unfriend failed', e));
      } else {
        failing++;
        if (isOffline(err)) offline++;
        log('Status update failed', err);
      }
    }
  });

  const updateLink = (key: Link, friends: Map<string, Presence>) => forLink(key, async (link) => {
    if (link.state !== 'connected' && link.state !== 'paused') return;
    const presence = friends.get(link.nsaId ?? '');
    if (!presence) return handleMissing(link);
    misses.delete(idOf(link));
    if (link.state === 'connected') {
      const hidden = presence.playing && store.getHidden(link).has(presence.gameId);
      await updateStatus(link, hidden ? { playing: false } : presence);
    } else if (hasStatus(link)) await links.endStatus(link);
  });

  /** For people who signed in before we saved names, or when Slack didn't answer. */
  async function findNames() {
    const missing = store.listLinks()
      .filter((link) => !link.slackName && now() - (nameAskedAt.get(idOf(link)) ?? -Infinity) >= NAME_RETRY)
      .slice(0, NAMES_PER_TICK);
    for (const key of missing) {
      await forLink(key, async (link) => {
        nameAskedAt.set(idOf(link), now());
        try {
          saveName(link, await slack.getStatus(link.slackToken));
        } catch (err) {
          if (err instanceof SlackRateLimited || err instanceof SlackTokenRevoked) throw err;
          // Their status is fine, so don't count it as a failed update.
          log('Finding a name failed', err);
        }
      });
    }
  }

  /** In a long outage we can't tell if they're still playing, so end it. */
  async function restoreExpired() {
    for (const link of store.listLinks()) {
      const expired = link.lastExpiresAt !== null && link.lastExpiresAt <= now();
      if (expired && hasStatus(link)) await forLink(link, links.endStatus);
    }
  }

  function connect(link: Link) {
    accepting.delete(link.nsaId!);
    if (store.getLink(link)?.nsaId === link.nsaId) store.updateLink(link, { state: 'connected', waitingSince: null });
  }

  async function acceptRequest(link: Link, requests: FriendRequest[]) {
    // Nintendo's times may be whole seconds.
    const since = Math.floor(link.waitingSince! / 1000) * 1000;
    const request = requests.find((r) => r.nsaId === link.nsaId && r.createdAt >= since);
    if (!request) return false;
    accepting.add(request.nsaId);
    await nintendo.accept(request.id);
    connect(link);
    return true;
  }

  const waiting = () => store.listLinks().filter((link) => link.state === 'waiting');

  async function acceptAll(keys: Link[]) {
    let accepted = 0;
    let failed = false;
    const requests = await nintendo.listRequests();
    for (const key of keys) {
      await lock(key, async () => {
        const link = store.getLink(key);
        if (link?.state === 'waiting' && (await acceptRequest(link, requests))) accepted++;
      }).catch((err) => {
        failed = true;
        log('Accepting a request failed', err);
      });
    }
    return { accepted, failed };
  }

  async function checkRequests() {
    const start = now();
    if (failingSince !== null || start < quickPausedUntil) return false;
    const recent = waiting().filter((link) => start - (link.waitingSince ?? 0) < QUICK_FOR);
    if (!recent.length) return false;
    try {
      const { accepted, failed } = await acceptAll(recent);
      if (failed) quickPausedUntil = now() + QUICK_PAUSE;
      return accepted > 0;
    } catch (err) {
      log('Friend requests failed', err);
      quickPausedUntil = now() + QUICK_PAUSE;
      return false;
    }
  }

  async function handleWaiting(friends: Map<string, Presence>) {
    // Accepted earlier, but the reply got lost.
    for (const link of waiting()) if (accepting.has(link.nsaId!) && friends.has(link.nsaId!)) connect(link);
    if (waiting().length) await acceptAll(waiting());
  }

  async function tick() {
    failing = 0;
    try {
      await check();
    } finally {
      failedUpdates = failing;
    }
  }

  async function check() {
    const start = now();
    offline = 0;
    if (failingSince !== null && !alerted && start - failingSince >= ALERT_AFTER) {
      alerted = await sendAlert(
        `nsslack can't reach Nintendo (${reason}). Statuses are paused. If Nintendo is up, restart it or run bot:login.`,
      );
    }
    if (start < retryAt) return restoreExpired();

    for (const link of store.listLinks()) if (waitingExpired(link, start)) store.updateLink(link, UNLINKED);

    let friends: Map<string, Presence>;
    try {
      friends = new Map((await nintendo.listFriends()).map((f) => [f.nsaId, f.presence]));
    } catch (err) {
      log('Nintendo check failed', err);
      reason = reasonOf(err);
      failures++;
      failingSince ??= start;
      retryAt = start + Math.min(MINUTE * 2 ** (failures - 1), MAX_BACKOFF);
      return restoreExpired();
    }
    lastSuccessAt = now();
    record(friends, lastSuccessAt);
    failures = 0;
    failingSince = null;
    if (alerted) {
      await sendAlert('nsslack can reach Nintendo again.');
      alerted = false;
    }

    for (const link of store.listLinks()) await updateLink(link, friends);
    await handleWaiting(friends).catch((err) => log('Friend requests failed', err));
    await findNames();
  }

  return {
    tick,
    checkRequests,
    health: () => ({
      lastSuccessAt, failedUpdates,
      nintendoError: failingSince === null ? null : reason,
      retryAt: failingSince === null ? null : retryAt,
      slackPausedUntil: slackPausedUntil > now() ? slackPausedUntil : null,
    }),
  };
}
