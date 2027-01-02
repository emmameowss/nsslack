import { normalizeFriendCode } from './nintendo.js';
import { isEmpty, isOurs } from './status.js';
import type { Link, LinkPatch, Links, NintendoApi, NintendoUser, SlackApi, SlackStatus, Store, UserKey } from './types.js';

export const WAITING_MS = 24 * 60 * 60_000;
const LOOKUP_MS = 10 * 60_000;

export const NO_STATUS = {
  lastRequested: null, lastRequestedEmoji: null, lastEmojiUrl: null, lastGameId: null, lastGameName: null, lastGameIconUrl: null, lastTried: null, lastText: null, lastEmoji: null, lastExpiresAt: null,
  savedText: null, savedEmoji: null, savedExpiresAt: null,
} satisfies LinkPatch;
export const UNLINKED = {
  ...NO_STATUS, state: 'new', nsaId: null, nickname: null, codeLast4: null, waitingSince: null,
} satisfies LinkPatch;

export const idOf = ({ teamId, userId }: UserKey) => `${teamId}.${userId}`;
export const waitingExpired = (link: Link, now: number) =>
  link.state === 'waiting' && now - (link.waitingSince ?? 0) >= WAITING_MS;

export const lastOf = (link: Link) =>
  link.lastText === null ? null : { text: link.lastText, emoji: link.lastEmoji ?? '' };
export const savedOf = (link: Link): SlackStatus | null =>
  link.savedText === null ? null : { text: link.savedText, emoji: link.savedEmoji ?? '', expiresAt: link.savedExpiresAt };
/** Whether we set this status. */
export const isFromUs = (store: Store, link: Link, current: SlackStatus) => isOurs(
  current, lastOf(link), [...[...store.getEmojis(link).values()].map((e) => e.emoji), ...(link.defaultEmoji ? [link.defaultEmoji] : [])], link.lastTried,
);
/** Something to clear or put back. */
export const hasStatus = (link: Link) => link.lastText !== null || link.savedText !== null;

export type Lock = <T>(key: UserKey, work: () => Promise<T>) => Promise<T>;

/** Runs work for the same person one at a time. */
export function createLock(): Lock {
  const last = new Map<string, Promise<unknown>>();
  return (key, work) => {
    const id = idOf(key);
    const run = (last.get(id) ?? Promise.resolve()).then(work);
    const done = run.catch(() => {}).then(() => {
      if (last.get(id) === done) last.delete(id);
    });
    last.set(id, done);
    return run;
  };
}

interface LinksDeps {
  store: Store;
  slack: SlackApi;
  nintendo: NintendoApi;
  lock: Lock;
  now: () => number;
}

export function createLinks({ store, slack, nintendo, lock, now }: LinksDeps): Links {
  const pending = new Map<string, { user: NintendoUser; codeLast4: string; at: number }>();

  function claimedByOther(key: UserKey, nsaId: string): boolean {
    const other = store.getLinkByNsaId(nsaId);
    if (!other || idOf(other) === idOf(key)) return false;
    if (!waitingExpired(other, now())) return true;
    store.updateLink(other, UNLINKED);
    return false;
  }

  async function endStatus(link: Link) {
    if (!hasStatus(link)) return;
    const current = await slack.getStatus(link.slackToken);
    if (isEmpty(current) || isFromUs(store, link, current)) {
      const saved = savedOf(link);
      if (saved && (saved.expiresAt ?? Infinity) > now()) await slack.restoreStatus(link.slackToken, saved);
      else if (!isEmpty(current)) await slack.clearStatus(link.slackToken);
    }
    store.updateLink(link, { ...NO_STATUS, lastStatusAt: now() });
  }

  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
      return true;
    } catch (err) {
      console.error('Clean-up step failed:', (err as Error).name);
      return false;
    }
  };

  /** Our status has no expiry, so try harder to clear it. */
  const clearStatus = async (link: Link) => (await attempt(() => endStatus(link))) || (await attempt(() => endStatus(link)));

  /** Always in the same order, so two moves can't wait for each other. */
  const lockBoth = <T>(a: UserKey, b: UserKey, work: () => Promise<T>) => {
    const [first, second] = idOf(a) < idOf(b) ? [a, b] : [b, a];
    return lock(first, () => lock(second, work));
  };

  const isUsed = (link: Link) => {
    if (link.state !== 'new') return true;
    const { sessions, totals } = store.getHistory(link, 'owner');
    return sessions.length > 0 || totals.size > 0;
  };

  /** Slack may give out the same token twice, so never revoke one in use. */
  async function keepOrRevoke(key: UserKey, token: string) {
    if (store.getLink(key)) store.saveSignIn(key, token);
    else await attempt(() => slack.revoke(token));
  }

  return {
    endStatus,

    async lookup(key, input) {
      const code = normalizeFriendCode(input);
      if (!code) return { ok: false, reason: 'invalid' };
      const user = await nintendo.lookupCode(code);
      if (!user) return { ok: false, reason: 'not_found' };
      if (claimedByOther(key, user.nsaId)) return { ok: false, reason: 'claimed' };
      pending.set(idOf(key), { user, codeLast4: code.slice(-4), at: now() });
      return { ok: true, user };
    },

    confirm: (key) => lock(key, async () => {
      const state = store.getLink(key)?.state;
      if (state === 'waiting') return 'ok';
      const found = pending.get(idOf(key));
      if (!found || now() - found.at > LOOKUP_MS || state !== 'new') return 'expired';
      const { nsaId, nickname } = found.user;
      if (claimedByOther(key, nsaId)) return 'claimed';

      // A fresh request is the proof that the account is theirs.
      const friends = await nintendo.listFriends();
      if (friends.some((f) => f.nsaId === nsaId)) await nintendo.removeFriend(nsaId);

      // Someone else may have confirmed meanwhile.
      if (claimedByOther(key, nsaId)) return 'claimed';
      store.updateLink(key, { state: 'waiting', nsaId, nickname, codeLast4: found.codeLast4, waitingSince: now() });
      pending.delete(idOf(key));
      return 'ok';
    }),

    cancel: (key) => lock(key, async () => {
      if (store.getLink(key)?.state === 'waiting') store.updateLink(key, UNLINKED);
    }),

    pause: (key) => lock(key, async () => {
      const link = store.getLink(key);
      if (link?.state !== 'connected') return;
      await attempt(() => endStatus(link));
      store.updateLink(key, { state: 'paused' });
      store.endSession(key, now());
    }),

    resume: (key) => lock(key, async () => {
      if (store.getLink(key)?.state === 'paused') store.updateLink(key, { state: 'connected' });
    }),

    disconnect: (key) => lock(key, async () => {
      const link = store.getLink(key);
      if (!link) return true;
      const cleared = await clearStatus(link);
      await attempt(() => slack.revoke(link.slackToken));
      const { nsaId } = link;
      if (nsaId && link.state !== 'waiting') await attempt(() => nintendo.removeFriend(nsaId));
      store.deleteLink(key);
      pending.delete(idOf(key));
      return cleared;
    }),

    async move(from, to, slackToken) {
      if (idOf(from) === idOf(to)) {
        return lock(to, async () => {
          const exists = store.getLink(to) !== null;
          await keepOrRevoke(to, slackToken);
          return exists ? 'same' : 'gone';
        });
      }
      return lockBoth(from, to, async () => {
        const link = store.getLink(from);
        const other = store.getLink(to);
        if (!link || (other && isUsed(other))) {
          await keepOrRevoke(to, slackToken);
          return link ? 'taken' : 'gone';
        }
        const cleared = await clearStatus(link);
        store.moveLink(from, to, { ...NO_STATUS, lastStatusAt: null, slackToken, slackName: null, slackAvatarUrl: null });
        for (const key of [from, to]) pending.delete(idOf(key));
        await attempt(() => slack.revoke(link.slackToken));
        return cleared ? 'moved' : 'stuck';
      });
    },
  };
}
