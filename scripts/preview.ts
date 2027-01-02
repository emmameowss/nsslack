// Local preview with fake Slack and Nintendo. Try codes starting 0000, 1111 or 2222 for errors.
import { serve } from '@hono/node-server';
import type { ApiKeyInfo, HistoryData, Link, Links, UserKey } from '../src/types.js';
import { createWeb } from '../src/web.js';

const port = Number(process.env.PORT || 3000);
const baseUrl = `http://localhost:${port}`;
const KEY: UserKey = { teamId: 'T1', userId: 'U1' };

let link: Link | null = null;
let apiKey: (ApiKeyInfo & { hash: string }) | null = null;
let accept: NodeJS.Timeout | undefined;

const patch = (p: Partial<Link>) => {
  if (link) link = { ...link, ...p };
};
const reset = { state: 'new', nickname: null, codeLast4: null } as const;
const blank: Link = { ...KEY, ...reset, slackToken: '', nsaId: null, waitingSince: null, lastText: null, lastEmoji: null, savedText: null, savedEmoji: null, savedExpiresAt: null, lastRequested: null, lastRequestedEmoji: null, lastEmojiUrl: null, lastGameId: null, lastGameName: null, lastGameIconUrl: null, showPlaying: false, showHistory: false, bio: null, isPublic: false, defaultEmoji: null, defaultEmojiRejected: false, wording: null, lastTried: null, lastStatusAt: null, slackName: null, slackAvatarUrl: null, lastExpiresAt: null };
// Public, so it opens signed out too: /people/U2
const kim: Link = {
  ...blank, userId: 'U2', state: 'connected', slackName: 'Kim', bio: 'mostly mario kart, sorry', showPlaying: true, showHistory: true, isPublic: true,
  lastGameId: 'g1', lastExpiresAt: Infinity,
};

const others = new Map<string, Link>([kim, { ...blank, userId: 'U3', state: 'paused', slackName: 'Ash' } as Link,
  { ...blank, userId: 'U4', state: 'waiting', slackName: 'Sam', waitingSince: Date.now() - 7_500_000 } as Link].map((l) => [l.userId, l]));
// Set DOWN=1 to see an outage on /admin.
const isDown = Boolean(process.env.DOWN);

const links: Omit<Links, 'endStatus'> = {
  async lookup(_key, code) {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 12) return { ok: false, reason: 'invalid' };
    if (digits.startsWith('0000')) return { ok: false, reason: 'not_found' };
    if (digits.startsWith('1111')) return { ok: false, reason: 'claimed' };
    if (digits.startsWith('2222')) throw new Error('Nintendo is down');
    patch({ nickname: 'Robin', codeLast4: digits.slice(-4) });
    return { ok: true, user: { nsaId: 'preview', nickname: 'Robin' } };
  },
  async confirm() {
    patch({ state: 'waiting' });
    // Pretend the friend request arrives.
    accept = setTimeout(() => patch({
      state: 'connected', lastRequested: 'Playing Super Smash Bros. Ultimate', lastGameId: 'g2', lastRequestedEmoji: ':mushroom:',
      lastEmojiUrl: 'https://a.slack-edge.com/production-standard-emoji-assets/14.0/apple-large/1f344.png', lastExpiresAt: Date.now() + 600_000,
    }), 20_000);
    return 'ok';
  },
  async cancel() {
    clearTimeout(accept);
    patch(reset);
  },
  async pause() {
    patch({ state: 'paused', lastRequested: null });
  },
  async resume() {
    patch({ state: 'connected' });
  },
  async disconnect({ userId }) {
    if (userId !== KEY.userId) return others.delete(userId);
    link = null;
    apiKey = null;
    return true;
  },
  async move() {
    return 'moved';
  },
};

// Start and stop a game so live updates show.
setInterval(() => {
  if (link?.state !== 'connected') return;
  patch({ lastRequested: link.lastRequested ? null : 'Playing Mario Kart World', lastGameId: 'g1', lastExpiresAt: Date.now() + 600_000 });
}, 20_000);

// Swatches in place of real icons. The later made up ones have none.
const games = ['Animal Crossing: New Horizons', 'Mario Kart World', 'Super Smash Bros. Ultimate', 'The Legend of Zelda: Tears of the Kingdom', 'Pokémon Violet',
  ...Array.from({ length: 70 }, (_, i) => `Made Up Game ${i + 1}`)]
  .map((name, i) => ({ id: `g${i}`, name, hasIcon: i < 8 }));
const swatch = (i: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 4 4" preserveAspectRatio="xMidYMid slice"><rect width="4" height="4" fill="hsl(${i * 47 + 20} 50% 58%)"/><circle cx="2" cy="2" r="1" fill="hsl(${i * 47 + 20} 50% 78%)"/></svg>`;
const hidden = new Set<string>();
const emojis = new Map([['g2', { emoji: ':not_a_real_one:', rejected: true }]]);

// Forty days of play: some past midnight, one approximate, one running.
const HOUR = 3_600_000;
const sample = (salt: number): HistoryData => ({
  sessions: Array.from({ length: 40 }, (_, i) => 39 - i).filter((day) => (day * salt) % 5 !== 1).map((day, id) => {
    const game = games[(day * salt) % 8]!;
    const length = day === 0 ? HOUR : (20 + ((day * 37 * salt) % 170)) * 60_000;
    const startedAt = day === 0 ? Date.now() - length : new Date().setHours(0, 0, 0, 0) - day * 24 * HOUR + (17 + (day % 7)) * HOUR;
    const lastSeenAt = startedAt + length;
    return { id, game, gameId: game.id, startedAt, lastSeenAt, endedAt: day === 0 ? null : lastSeenAt, approximate: day === 2, final: false };
  }).concat([[2, 8], [10, 25], [14, 12], [14.8, 4], [17, 41], [21, 9]].map(([hour, minutes], i) => {
    // Yesterday: lots of short ones.
    const game = games[i % 3 ? 1 : 2]!;
    const startedAt = new Date().setHours(0, 0, 0, 0) - 24 * HOUR + hour! * HOUR;
    const lastSeenAt = startedAt + minutes! * 60_000;
    return { id: 100 + i, game, gameId: game.id, startedAt, lastSeenAt, endedAt: lastSeenAt, approximate: false, final: false };
  })).sort((a, b) => a.startedAt - b.startedAt),
  totals: new Map([84, 61, 20, 14, 12, 9].map((hours, i) =>
    [`g${[1, 2, 4, 0, 5, 3][i]}`, { minutes: hours * 60, firstPlayedAt: Date.parse('2025-06-05') }])),
});

const app = createWeb({
  config: { baseUrl, sessionSecret: 'preview-only', slackTeamId: KEY.teamId, sourceUrl: 'https://github.com', adminUserIds: [KEY.userId] },
  store: {
    getLink: ({ userId }) => userId === KEY.userId ? link : others.get(userId) ?? null,
    listLinks: () => [...(link ? [{ ...link, slackName: 'Robin', lastStatusAt: Date.now() - 65_000 }] : []), ...others.values()],
    updateLink: (_key, p) => patch(p),
    setApiKey: (_key, hash, now) => void (apiKey = { hash, createdAt: now, lastUsedAt: null }),
    deleteApiKey: () => void (apiKey = null),
    getApiKey: () => apiKey,
    markApiKeyUsed: (_key, now) => {
      if (apiKey) apiKey.lastUsedAt = now;
    },
    getLinkByApiKey: (hash) => hash === apiKey?.hash ? link : null,
    listGames: () => games,
    getGame: (id) => games.find((g) => g.id === id) ?? null,
    listPeople: () => [
      { userId: 'U2', name: 'Kim', avatarUrl: null, game: games[1]! },
      { userId: 'U3', name: 'Ash', avatarUrl: null, game: null },
    ],
    getHistory: ({ userId }) => sample(userId === 'U2' ? 5 : 1),
    getHidden: () => hidden,
    setHidden: (_key, id, hide) => void (hide ? hidden.add(id) : hidden.delete(id)),
    getIcon: (id) => ({ type: 'image/svg+xml', body: new TextEncoder().encode(swatch(Number(id.slice(1)))) }),
    hasArt: () => false,
    getArt: () => null,
    getEmojis: () => emojis,
    setEmoji: (_key, id, emoji) => {
      if (emoji) emojis.set(id, { emoji, rejected: false });
      else emojis.delete(id);
    },
    saveSignIn: () => {
      link ??= { ...blank };
    },
  },
  slack: {
    authorizeUrl: (state) => `/slack/callback?code=preview&state=${state}`,
    exchangeCode: async () => ({ ...KEY, token: 'preview' }),
    revoke: async () => {},
    listEmojis: async () => new Map([
      ['mushroom-dance', 'https://a.slack-edge.com/production-standard-emoji-assets/14.0/apple-large/1f344.png'], ['shroom', 'alias:mushroom'],
    ]),
    getStatus: async () => ({
      text: '', emoji: '', expiresAt: null, name: 'Robin',
      avatarUrl: 'https://a.slack-edge.com/production-standard-emoji-assets/14.0/apple-large/1f344.png',
    }),
  },
  nintendo: { botFriendCode: async () => '1234-5678-9012' },
  links,
  worker: {
    health: () => isDown
      ? { lastSuccessAt: Date.now() - 840_000, nintendoError: 'TimeoutError', retryAt: Date.now() + 240_000, slackPausedUntil: null, failedUpdates: 2 }
      : { lastSuccessAt: Date.now() - 20_000, nintendoError: null, retryAt: null, slackPausedUntil: null, failedUpdates: 0 },
  },
  lastBackupAt: () => Date.now() - 5 * HOUR,
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => console.log(`Preview: ${baseUrl}`));
