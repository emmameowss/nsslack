import { randomBytes } from 'node:crypto';
import { vi } from 'vitest';
import { createCipher } from '../src/crypto.js';
import { createExclusive, createLinks } from '../src/links.js';
import { openStore } from '../src/store.js';
import type { FriendRequest, LinkPatch, NintendoApi, Presence, SlackApi, SlackStatus } from '../src/types.js';
import { createWorker } from '../src/worker.js';

export const MIN = 60_000;
export const key = (userId: string) => ({ teamId: 'T1', userId });
export const OURS = { text: 'Playing Smash', emoji: ':video_game:', expiresAt: 1 };
export const LUNCH = { text: 'Lunch', emoji: ':pizza:', expiresAt: null };

/** Slack tokens are `tok-<user>`, Nintendo IDs `n-<user>`. */
export function world() {
  const clock = { now: 1_800_000_000_000 };
  const statuses = new Map<string, SlackStatus>();
  const friends = new Map<string, Presence>();
  const requests: FriendRequest[] = [];
  const store = openStore(':memory:', createCipher(randomBytes(32)));

  const slack = {
    authorizeUrl: vi.fn<SlackApi['authorizeUrl']>(() => ''),
    exchangeCode: vi.fn<SlackApi['exchangeCode']>(),
    getStatus: vi.fn<SlackApi['getStatus']>(async (token) => statuses.get(token) ?? { text: '', emoji: '', expiresAt: null }),
    setStatus: vi.fn<SlackApi['setStatus']>(async (token, text, expiresAt) => {
      const stored = { text: text.replace('&', '&amp;'), emoji: ':video_game:', expiresAt };
      statuses.set(token, stored);
      return stored;
    }),
    restoreStatus: vi.fn<SlackApi['restoreStatus']>(async (token, status) => void statuses.set(token, status)),
    clearStatus: vi.fn<SlackApi['clearStatus']>(async (token) => void statuses.delete(token)),
    revoke: vi.fn<SlackApi['revoke']>(async () => {}),
  };
  const nintendo = {
    lookupCode: vi.fn<NintendoApi['lookupCode']>(async () => ({ nsaId: 'n-U1', nickname: 'Robin' })),
    botFriendCode: vi.fn<NintendoApi['botFriendCode']>(async () => '1234-5678-9012'),
    listFriends: vi.fn<NintendoApi['listFriends']>(async () => [...friends].map(([nsaId, presence]) => ({ nsaId, presence }))),
    listRequests: vi.fn<NintendoApi['listRequests']>(async () => [...requests]),
    accept: vi.fn<NintendoApi['accept']>(async (id) => {
      const [request] = requests.splice(requests.findIndex((r) => r.id === id), 1);
      friends.set(request!.nsaId, { playing: false });
    }),
    removeFriend: vi.fn<NintendoApi['removeFriend']>(async (nsaId) => void friends.delete(nsaId)),
  };
  const alert = vi.fn(async (_message: string) => {});
  const now = () => clock.now;
  const exclusive = createExclusive();
  const links = createLinks({ store, slack, nintendo, exclusive, now });
  const newWorker = () => createWorker({ store, slack, nintendo, links, exclusive, alert, now });

  return {
    clock, statuses, friends, requests, store, slack, nintendo, alert, links, newWorker,
    worker: newWorker(),
    add(userId: string, patch: LinkPatch = {}) {
      store.saveSignIn(key(userId), `tok-${userId}`);
      store.updateLink(key(userId), { nsaId: `n-${userId}`, nickname: userId, state: 'connected', ...patch });
    },
    play(userId: string, game: string | null) {
      friends.set(`n-${userId}`, game ? { playing: true, game } : { playing: false });
    },
    link: (userId = 'U1') => store.getLink(key(userId)),
  };
}
