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
      state: 'connected', lastRequested: 'Playing Super Smash Bros. Ultimate', lastExpiresAt: Date.now() + 600_000,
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
  },
};

// Start and stop a game so live updates show.
setInterval(() => {
  if (link?.state !== 'connected') return;
  patch({ lastRequested: link.lastRequested ? null : 'Playing Mario Kart World', lastExpiresAt: Date.now() + 600_000 });
}, 20_000);

const app = createWeb({
  config: { baseUrl, sessionSecret: 'preview-only', slackTeamId: KEY.teamId, sourceUrl: 'https://github.com' },
  store: {
    getLink: () => link,
    saveSignIn: () => {
      link ??= { ...KEY, ...reset, slackToken: '', nsaId: null, waitingSince: null, lastText: null, lastEmoji: null, savedText: null, savedEmoji: null, savedExpiresAt: null, lastRequested: null, lastExpiresAt: null };
    },
  },
  slack: {
    authorizeUrl: (state) => `/slack/callback?code=preview&state=${state}`,
    exchangeCode: async () => ({ ...KEY, token: 'preview' }),
    revoke: async () => {},
  },
  nintendo: { botFriendCode: async () => '1234-5678-9012' },
  links,
  worker: { health: () => ({ lastSuccessAt: Date.now() }) },
});

serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => console.log(`Preview: ${baseUrl}`));
