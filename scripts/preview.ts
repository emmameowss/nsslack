// Local preview with fake Slack and Nintendo. Try codes starting 0000, 1111 or 2222 for errors.
import { serve } from '@hono/node-server';
import type { Link, Links, UserKey } from '../src/types.js';
import { createWeb } from '../src/web.js';

const port = 3000;
const baseUrl = `http://localhost:${port}`;
const KEY: UserKey = { teamId: 'T1', userId: 'U1' };

let link: Link | null = null;
let accept: NodeJS.Timeout | undefined;

const patch = (p: Partial<Link>) => {
  if (link) link = { ...link, ...p };
};
const reset = { state: 'new', nickname: null, codeLast4: null } as const;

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
  async disconnect() {
    link = null;
    return true;
  },
};

// Start and stop a game so live updates show.
setInterval(() => {
  if (link?.state !== 'connected') return;
  patch({ lastRequested: link.lastRequested ? null : 'Playing Mario Kart World', lastGameId: 'g1', lastExpiresAt: Date.now() + 600_000 });
}, 20_000);

// Swatches in place of real icons. Zelda has none yet.
const games = ['Animal Crossing: New Horizons', 'Mario Kart World', 'Super Smash Bros. Ultimate', 'The Legend of Zelda: Tears of the Kingdom', 'Pokémon Violet',
  ...Array.from({ length: 70 }, (_, i) => `Made Up Game ${i + 1}`)]
  .map((name, i) => ({ id: `g${i}`, name, hasIcon: i < 3 }));
const swatch = (i: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="hsl(${i * 110} 60% 55%)"/></svg>`;
const hidden = new Set<string>();
const emojis = new Map([['g2', { emoji: ':not_a_real_one:', rejected: true }]]);

const app = createWeb({
  config: { baseUrl, sessionSecret: 'preview-only', slackTeamId: KEY.teamId, sourceUrl: 'https://github.com' },
  store: {
    getLink: () => link,
    updateLink: (_key, p) => patch(p),
    listPlaying: () => [
      { name: 'Kim', avatarUrl: null, game: games[1]! },
      ...(link?.showPlaying && link.lastRequested ? [{ name: 'Robin', avatarUrl: link.slackAvatarUrl, game: games[1]! }] : []),
      { name: 'Ash', avatarUrl: null, game: games[4]! },
    ],
    listGames: () => games,
    getGame: (id) => games.find((g) => g.id === id) ?? null,
    getHidden: () => hidden,
    setHidden: (_key, id, hide) => void (hide ? hidden.add(id) : hidden.delete(id)),
    getIcon: (id) => ({ type: 'image/svg+xml', body: new TextEncoder().encode(swatch(Number(id.slice(1)))) }),
    getEmojis: () => emojis,
    setEmoji: (_key, id, emoji) => {
      if (emoji) emojis.set(id, { emoji, rejected: false });
      else emojis.delete(id);
    },
    saveSignIn: () => {
      link ??= { ...KEY, ...reset, slackToken: '', nsaId: null, waitingSince: null, lastText: null, lastEmoji: null, savedText: null, savedEmoji: null, savedExpiresAt: null, lastRequested: null, lastRequestedEmoji: null, lastEmojiUrl: null, lastGameId: null, showPlaying: false, showHistory: false, slackName: null, slackAvatarUrl: null, lastExpiresAt: null };
    },
  },
  slack: {
    authorizeUrl: (state) => `/slack/callback?code=preview&state=${state}`,
    exchangeCode: async () => ({ ...KEY, token: 'preview' }),
    revoke: async () => {},
    getStatus: async () => ({
      text: '', emoji: '', expiresAt: null, name: 'Robin',
      avatarUrl: 'https://a.slack-edge.com/production-standard-emoji-assets/14.0/apple-large/1f344.png',
    }),
  },
  nintendo: { botFriendCode: async () => '1234-5678-9012' },
  links,
  worker: { health: () => ({ lastSuccessAt: Date.now() }) },
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => console.log(`Preview: ${baseUrl}`));
