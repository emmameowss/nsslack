import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiKeyInfo, EmojiChoice, Health, HistoryData, Link, LookupResult, MoveResult, Person, PlaySession, SlackStatus } from '../src/types.js';
import { hashApiKey } from '../src/api.js';
import { artId } from '../src/icons.js';
import { SlackMissingScope } from '../src/slack.js';
import { createWeb } from '../src/web.js';

const BASE = 'https://status.example.com';
const NOW = 1_800_000_000_000;
const EDITION = 'https://x.nintendo.net/s2';
const KEY = { teamId: 'T1', userId: 'U1' };

function setup() {
  const db = new Map<string, Link>();
  const apiKeys = new Map<string, ApiKeyInfo & { hash: string }>();
  const clock = { now: NOW };
  const store = {
    getLink: vi.fn((k: { userId: string }) => db.get(k.userId) ?? null),
    listLinks: vi.fn(() => [...db.values()]),
    saveSignIn: vi.fn((k: typeof KEY) => {
      if (!db.has(k.userId)) db.set(k.userId, link());
    }),
    listGames: vi.fn(() => [{ id: 'g1', name: 'Smash <3', hasIcon: true }, { id: 'g2', name: 'Zelda', hasIcon: false }]),
    getIcon: vi.fn((id: string) => (id === 'g1' ? { type: 'image/png', body: new Uint8Array([1, 2]) } : null)),
    hasArt: vi.fn((id: string) => id === artId(EDITION)),
    getArt: vi.fn((id: string) => (id === artId(EDITION) ? { type: 'image/png', body: new Uint8Array([3, 4]) } : null)),
    getEmojis: vi.fn(() => new Map<string, EmojiChoice>()),
    setEmoji: vi.fn(),
    updateLink: vi.fn(),
    getGame: vi.fn((id: string) => (id === 'g1' ? { id: 'g1', name: 'Smash <3', hasIcon: true } : null)),
    getHidden: vi.fn(() => new Set<string>()),
    setHidden: vi.fn(),
    listPeople: vi.fn((): Person[] => []),
    setApiKey: vi.fn((k: { userId: string }, hash: string, now: number) => void apiKeys.set(k.userId, { hash, createdAt: now, lastUsedAt: null })),
    deleteApiKey: vi.fn((k: { userId: string }) => void apiKeys.delete(k.userId)),
    getApiKey: vi.fn((k: { userId: string }) => apiKeys.get(k.userId) ?? null),
    markApiKeyUsed: vi.fn((k: { userId: string }, now: number) => void (apiKeys.get(k.userId)!.lastUsedAt = now)),
    getLinkByApiKey: vi.fn((hash: string) => [...db.values()].find((l) => apiKeys.get(l.userId)?.hash === hash) ?? null),
    getHistory: vi.fn((_key: { userId: string }, _viewer: 'owner' | 'others'): HistoryData => ({ sessions: [], totals: new Map() })),
  };
  const slack = {
    authorizeUrl: vi.fn((state: string) => `https://slack.com/oauth/v2/authorize?state=${state}`),
    exchangeCode: vi.fn(async () => ({ ...KEY, token: 'xoxp-secret' })),
    revoke: vi.fn(async () => {}),
    listEmojis: vi.fn(async () => new Map([['blobcat', 'https://emoji.slack-edge.com/T1/blobcat/a.png'], ['cat-alias', 'alias:blobcat'], ['shroom', 'alias:mushroom']])),
    getStatus: vi.fn(async (): Promise<SlackStatus> => ({ text: '', emoji: '', expiresAt: null, name: 'Robin', avatarUrl: 'https://a' })),
  };
  const nintendo = { botFriendCode: vi.fn(async () => '1234-5678-9012') };
  const links = {
    lookup: vi.fn(async (): Promise<LookupResult> => ({ ok: true, user: { nsaId: 'n1', nickname: 'Robin' } })),
    confirm: vi.fn(async (): Promise<'ok' | 'expired' | 'claimed'> => 'ok'),
    cancel: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    disconnect: vi.fn(async (_key: { teamId: string; userId: string }) => true),
    move: vi.fn(async (_from: typeof KEY, _to: typeof KEY, _token: string): Promise<MoveResult> => 'moved'),
  };
  const health: Health = { lastSuccessAt: NOW, nintendoError: null, retryAt: null, slackPausedUntil: null, failedUpdates: 0 };
  const config = { baseUrl: BASE, sessionSecret: 'test-secret', slackTeamId: 'T1', sourceUrl: 'https://example.com/src', adminUserIds: ['U1'] };
  const app = createWeb({ config, store, slack, nintendo, links, worker: { health: () => health }, lastBackupAt: () => clock.now - 3_600_000, now: () => clock.now });
  return { app, clock, db, store, slack, nintendo, links, health };
}

function link(patch: Partial<Link> = {}): Link {
  return { ...KEY, slackToken: '', nsaId: null, waitingSince: null, lastText: null, lastEmoji: null, savedText: null, savedEmoji: null, savedExpiresAt: null, nickname: null, codeLast4: null, state: 'new', lastRequested: null, lastRequestedEmoji: null, lastEmojiUrl: null, lastGameId: null, lastGameName: null, lastGameIconUrl: null, showPlaying: false, showHistory: false, bio: null, isPublic: false, defaultEmoji: null, defaultEmojiRejected: false, wording: null, lastTried: null, lastStatusAt: null, slackName: null, slackAvatarUrl: null, lastExpiresAt: null, ...patch };
}

const cookieOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

let t: ReturnType<typeof setup>;
beforeEach(() => {
  t = setup();
});

async function signIn(patch: Partial<Link> = {}) {
  const start = await t.app.request('/slack/start');
  const state = new URL(start.headers.get('location')!).searchParams.get('state');
  const res = await t.app.request(`/slack/callback?code=abc&state=${state}`, { headers: { cookie: cookieOf(start) } });
  t.db.set(KEY.userId, link(patch));
  t.store.updateLink.mockClear();
  t.slack.getStatus.mockClear();
  return res;
}

const get = (cookie: string, path = '/') => t.app.request(path, { headers: { cookie } });
const post = (cookie: string, path: string, body: Record<string, string> = {}, origin: string | null = BASE) =>
  t.app.request(path, {
    method: 'POST',
    headers: { cookie, ...(origin ? { origin } : {}) },
    body: new URLSearchParams(body),
  });

describe('sign-in', () => {
  it('rejects a missing or wrong state', async () => {
    const start = await t.app.request('/slack/start');
    expect((await t.app.request('/slack/callback?code=abc')).status).toBe(400);
    const wrong = await t.app.request('/slack/callback?code=abc&state=nope', { headers: { cookie: cookieOf(start) } });
    expect(wrong.status).toBe(400);
    expect(t.slack.exchangeCode).not.toHaveBeenCalled();
  });

  it('refuses other workspaces and revokes the token', async () => {
    t.slack.exchangeCode.mockResolvedValue({ teamId: 'T2', userId: 'U1', token: 'xoxp-other' });
    const res = await signIn();
    expect(res.status).toBe(403);
    expect(t.store.saveSignIn).not.toHaveBeenCalled();
    expect(t.slack.revoke).toHaveBeenCalledWith('xoxp-other');
  });

  it('sets a locked-down 30-day session cookie', async () => {
    const res = await signIn();
    expect(res.headers.get('location')).toBe('/');
    const session = res.headers.getSetCookie().find((c) => c.includes('session='))!;
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=2592000']) expect(session).toContain(attr);
    expect(session).not.toContain('xoxp');
  });

  it('treats a changed cookie as signed out', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    expect(await (await get(cookie)).text()).toContain('action="/pause"');
    expect(await (await get(cookie.replace('U1', 'U2'))).text()).toContain('sign in with slack');
  });

  it('handles someone declining in Slack', async () => {
    const res = await t.app.request('/slack/callback?error=access_denied');
    expect(res.headers.get('location')).toBe('/?notice=declined');
    expect(await (await t.app.request('/?notice=declined')).text()).toContain('you cancelled the slack sign in');
  });

  it('explains when Slack fails', async () => {
    t.slack.exchangeCode.mockRejectedValue(new Error('xoxp-leak'));
    const res = await signIn();
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('xoxp-leak');
  });
});

describe('changing slack account', () => {
  const U2 = { teamId: 'T1', userId: 'U2' };
  /** Opens a page that goes to Slack. Returns the cookies and state to come back with. */
  async function leave(cookie: string, path = '/slack/change') {
    const res = await get(cookie, path);
    return { cookie: [cookie, cookieOf(res)].filter(Boolean).join('; '), state: new URL(res.headers.get('location')!).searchParams.get('state')! };
  }
  const comeBack = ({ cookie, state }: { cookie: string; state: string }) => get(cookie, `/slack/callback?code=abc&state=${state}`);

  async function start() {
    // Without the emptied state cookie, which browsers drop.
    const session = cookieOf(await signIn({ state: 'connected', slackName: '<b>Robin' })).split('; ').find((c) => c.includes('session='))!;
    t.store.saveSignIn.mockClear();
    t.slack.exchangeCode.mockClear();
    t.slack.exchangeCode.mockResolvedValue({ ...U2, token: 'xoxp-new' });
    return session;
  }

  it('offers it on my switch', async () => {
    const body = await (await get(await start(), '/switch')).text();
    expect(body).toContain('&lt;b&gt;Robin');
    expect(body).toContain('href="/slack/change"');
  });
  it('needs a sign-in', async () => {
    expect((await t.app.request('/slack/change')).headers.get('location')).toBe('/');
    expect(t.slack.authorizeUrl).not.toHaveBeenCalled();
  });
  it.each(['moved', 'stuck'] as const)('signs in as the new account (%s)', async (result) => {
    t.links.move.mockResolvedValue(result);
    const res = await comeBack(await leave(await start()));
    expect(t.links.move.mock.calls).toEqual([[KEY, U2, 'xoxp-new']]);
    expect(t.store.saveSignIn).not.toHaveBeenCalled();
    expect(t.store.updateLink).toHaveBeenCalledWith(U2, { slackName: 'Robin', slackAvatarUrl: 'https://a' });
    expect(res.headers.get('location')).toBe(`/switch?notice=${result}`);
    expect(cookieOf(res)).toContain('session=T1.U2.');
  });
  it.each(['same', 'taken'] as const)('stays signed in as the old account (%s)', async (result) => {
    t.links.move.mockResolvedValue(result);
    const res = await comeBack(await leave(await start()));
    expect(res.headers.get('location')).toBe(`/switch?notice=${result}`);
    expect(cookieOf(res)).not.toContain('session=');
  });
  it('does not move once signed out', async () => {
    const session = await start();
    const { cookie, state } = await leave(session);
    expect((await comeBack({ cookie: cookie.replace(session, ''), state })).status).toBe(400);
    for (const f of [t.slack.exchangeCode, t.links.move, t.store.saveSignIn]) expect(f).not.toHaveBeenCalled();
  });
  it('says it expired if the old account is gone', async () => {
    t.links.move.mockResolvedValue('gone');
    const res = await comeBack(await leave(await start()));
    expect(res.status).toBe(400);
    expect(cookieOf(res)).not.toContain('session=');
  });
  it('forgets an abandoned move', async () => {
    const session = await start();
    await leave(session);
    await comeBack(await leave(session, '/slack/start'));
    expect(t.store.saveSignIn).toHaveBeenCalledWith(U2, 'xoxp-new');
    expect(t.links.move).not.toHaveBeenCalled();
  });
  it('refuses other workspaces', async () => {
    const session = await start();
    t.slack.exchangeCode.mockResolvedValue({ teamId: 'T2', userId: 'U2', token: 'xoxp-other' });
    expect((await comeBack(await leave(session))).status).toBe(403);
    expect(t.slack.revoke).toHaveBeenCalledWith('xoxp-other');
    expect(t.links.move).not.toHaveBeenCalled();
  });
  it('goes back to my switch after declining', async () => {
    const { cookie } = await leave(await start());
    expect((await get(cookie, '/slack/callback?error=access_denied')).headers.get('location')).toBe('/switch?notice=declined');
  });
  it.each([
    ['moved', 'your slack account is changed</p>'],
    ['stuck', "your slack account is changed. slack didn't answer, so if your game status is still on the old account, clear it yourself"],
    ['same', "that's the account you already use. switch accounts in slack, then try again"],
    ['taken', 'that slack account already uses nsslack. disconnect it first, then try again'],
    ['declined', 'you cancelled the slack sign in'],
  ])('shows how it went (%s)', async (notice, text) => {
    expect(await (await get(await start(), `/switch?notice=${notice}`)).text()).toContain(text);
  });
  it('ignores unknown notices', async () => {
    for (const notice of ['nope', 'constructor']) expect(await (await get(await start(), `/switch?notice=${notice}`)).text()).not.toContain('role="status"');
  });
});

describe('form protection', () => {
  it.each([null, 'https://evil.example'])('rejects origin %s', async (origin) => {
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    expect((await post(cookie, '/disconnect', {}, origin)).status).toBe(403);
    expect(t.links.disconnect).not.toHaveBeenCalled();
  });

  it('sends signed-out posts home', async () => {
    const res = await post('', '/pause');
    expect(res.headers.get('location')).toBe('/');
    expect(t.links.pause).not.toHaveBeenCalled();
  });

  it('keeps an origin on form posts and blocks framing', async () => {
    const res = await t.app.request('/');
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('pages', () => {
  it('shows the signed-out page', async () => {
    const body = await (await t.app.request('/')).text();
    expect(body).toContain('show your switch game as your slack status');
  });

  it('asks a new person for their code', async () => {
    expect(await (await get(cookieOf(await signIn()))).text()).toContain('name="code"');
  });

  it('asks them to confirm the nickname, escaped', async () => {
    t.links.lookup.mockResolvedValue({ ok: true, user: { nsaId: 'n1', nickname: '<script>' } });
    const body = await (await post(cookieOf(await signIn()), '/link/lookup', { code: 'SW-1111-2222-3333' })).text();
    expect(t.links.lookup).toHaveBeenCalledWith(KEY, 'SW-1111-2222-3333');
    expect(body).toContain('&lt;script&gt;');
    expect(body).not.toContain('<script>');
    expect(body).toContain('action="/link/confirm"');
  });

  it('keeps the account page up to date', async () => {
    const res = await get(cookieOf(await signIn({ state: 'connected' })));
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self'");
    const body = await res.text();
    expect(body).toContain('id="live"');
    expect(body).toContain('/assets/live.js');
  });

  it('shows the bot code while waiting, and refreshes', async () => {
    const body = await (await get(cookieOf(await signIn({ state: 'waiting' })))).text();
    expect(body).toContain('SW-1234-5678-9012');
    expect(body).toContain('if you sent a request before opening this page, cancel it and send a new one');
    expect(body).toContain('<noscript><meta http-equiv="refresh" content="15"></noscript>');
    expect(body).toContain('data-page="waiting" data-every="3"');
    expect(body).toContain('/assets/live.js');
  });

  it('shows the current game', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected', nickname: 'Robin', codeLast4: '3333', lastRequested: 'Playing Mario Kart World', lastExpiresAt: NOW + 1 }));
    const body = await (await get(cookie)).text();
    expect(body).toContain('<h1>Mario Kart World</h1>');
    expect(body).not.toContain('3333');
  });

  it('puts names on the two biggest tiles and times on all of them', async () => {
    const session = (id: number, hours: number) => ({
      id, gameId: `g${id}`, startedAt: NOW - 100 * 3_600_000, lastSeenAt: NOW - (100 - hours) * 3_600_000, endedAt: NOW - (100 - hours) * 3_600_000,
      approximate: false, final: false, game: { id: `g${id}`, name: `Game ${id}`, hasIcon: true },
    });
    t.store.getHistory.mockReturnValue({ sessions: [session(1, 5), session(2, 20), session(3, 9)], totals: new Map() });
    t.store.getGame.mockReturnValue({ id: 'g1', name: 'Game 1', hasIcon: true });
    const body = await (await get(cookieOf(await signIn({ state: 'connected', lastGameId: 'g1', lastRequested: 'Playing Game 1', lastExpiresAt: NOW + 1 })))).text();
    // Hidden games are left out.
    expect(t.store.getHistory).toHaveBeenCalledWith(KEY, 'others');
    const labels = [...body.matchAll(/<div class="label"><div>(.+?)<\/div>/g)].map((m) => m[1]);
    expect(labels).toEqual([
      '<h1>Game 1</h1><span>playing now, 5h so far</span>',
      '<b class="">Game 2</b><span>20h</span>',
      '<b class="sr">Game 3</b><span>9h</span>',
    ]);
  });

  it('shows the edition being played, with its own art', async () => {
    const playing = { state: 'connected', lastGameId: 'g1', lastGameName: 'Smash Switch 2 Edition', lastRequested: 'Playing Smash Switch 2 Edition', lastExpiresAt: NOW + 1 } as const;
    const body = await (await get(cookieOf(await signIn({ ...playing, lastGameIconUrl: EDITION })))).text();
    expect(body).toContain('<h1>Smash Switch 2 Edition</h1>');
    expect(body).toContain(`<img src="/art/${artId(EDITION)}" alt="">`);
    // The games page only knows the shared name.
    expect(body).toContain('href="/games?q=Smash+%3C3"');
    const art = await t.app.request(`/art/${artId(EDITION)}`);
    expect(art.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await art.arrayBuffer())).toEqual(new Uint8Array([3, 4]));
    expect((await t.app.request('/art/nope')).status).toBe(404);
  });

  it("uses the game's icon until the edition's art is saved", async () => {
    const body = await (await get(cookieOf(await signIn({
      state: 'connected', lastGameId: 'g1', lastGameName: 'Smash', lastGameIconUrl: 'https://x.nintendo.net/new', lastRequested: 'Playing Smash', lastExpiresAt: NOW + 1,
    })))).text();
    expect(body).toContain('<img src="/games/g1/icon" alt="">');
  });

  it('does not show an expired game', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected', lastRequested: 'Playing Mario Kart World', lastExpiresAt: NOW }));
    const body = await (await get(cookie)).text();
    expect(body).not.toContain('Mario Kart World');
    expect(body).toContain('let friends see your online status in your switch settings');
  });

  it('offers resume when paused', async () => {
    const body = await (await get(cookieOf(await signIn({ state: 'paused' })))).text();
    expect(body).toContain('action="/resume"');
    expect(body).not.toContain('action="/pause"');
  });

  it('loads styles and scripts from itself only', async () => {
    const body = await (await t.app.request('/')).text();
    expect(body).not.toMatch(/(href|src)="https?:[^"]+\.(css|js)"/);
    expect((await t.app.request('/assets/app.css')).headers.get('content-type')).toContain('text/css');
    expect(body).not.toContain('style=');
  });

  it('serves its own fonts', async () => {
    const page = await t.app.request('/');
    expect(page.headers.get('content-security-policy')).toContain("font-src 'self'");
    const css = await (await t.app.request('/assets/app.css')).text();
    const urls = [...css.matchAll(/url\((.+?)\)/g)].map((m) => m[1]!);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const font = await t.app.request(url);
      expect(font.headers.get('content-type')).toBe('font/woff2');
      expect(Buffer.from(await font.arrayBuffer()).toString('latin1', 0, 4)).toBe('wOF2');
    }
  });

  it('has a not-found page', async () => {
    expect((await t.app.request('/nope')).status).toBe(404);
  });
});

describe('linking', () => {
  it.each([
    ['invalid', "that's not a friend code"],
    ['not_found', "nobody has that friend code"],
    ['claimed', "someone already linked that switch. if it's yours, message whoever runs this site"],
  ] as const)('explains %s and keeps what was typed', async (reason, message) => {
    t.links.lookup.mockResolvedValue({ ok: false, reason });
    const res = await post(cookieOf(await signIn()), '/link/lookup', { code: 'SW-"1"' });
    const body = await res.text();
    expect(res.status).toBe(422);
    expect(body).toContain(message);
    expect(body).toContain('value="SW-&quot;1&quot;"');
  });

  it('limits lookups to ten an hour', async () => {
    const cookie = cookieOf(await signIn());
    for (let i = 0; i < 10; i++) expect((await post(cookie, '/link/lookup', { code: '1' })).status).toBe(200);
    expect((await post(cookie, '/link/lookup', { code: '1' })).status).toBe(429);
    expect(t.links.lookup).toHaveBeenCalledTimes(10);
  });

  it('survives Nintendo being down', async () => {
    t.links.lookup.mockRejectedValue(new Error('down'));
    t.nintendo.botFriendCode.mockRejectedValue(new Error('down'));
    const cookie = cookieOf(await signIn());
    const lookup = await post(cookie, '/link/lookup', { code: '1' });
    expect(lookup.status).toBe(503);
    expect(await lookup.text()).toContain("can't reach nintendo. try again in a few minutes");
    t.db.set('U1', link({ state: 'waiting' }));
    const waiting = await get(cookie);
    expect(waiting.status).toBe(200);
    expect(await waiting.text()).toContain("can't reach nintendo");
  });

  it('does not hang when Nintendo is slow', async () => {
    t.nintendo.botFriendCode.mockReturnValue(new Promise(() => {}));
    const cookie = cookieOf(await signIn({ state: 'waiting' }));
    expect(await (await get(cookie)).text()).toContain("can't reach nintendo");
    await get(cookie);
    expect(t.nintendo.botFriendCode).toHaveBeenCalledTimes(1);
  }, 10_000);

  it('does not look up a new code for someone already linked', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    expect((await post(cookie, '/link/lookup', { code: '1' })).headers.get('location')).toBe('/');
    expect(t.links.lookup).not.toHaveBeenCalled();
  });

  it('handles an expired or claimed confirmation', async () => {
    const cookie = cookieOf(await signIn());
    t.links.confirm.mockResolvedValue('expired');
    expect(await (await post(cookie, '/link/confirm')).text()).toContain('put your code in again');
    t.links.confirm.mockResolvedValue('claimed');
    expect(await (await post(cookie, '/link/confirm')).text()).toContain('someone already linked that switch');
  });

  it.each([
    ['/link/confirm', 'confirm', 'new'],
    ['/link/cancel', 'cancel', 'waiting'],
    ['/pause', 'pause', 'connected'],
    ['/resume', 'resume', 'paused'],
  ] as const)('%s acts and goes home', async (path, method, state) => {
    const res = await post(cookieOf(await signIn({ state })), path);
    expect(t.links[method]).toHaveBeenCalledWith(KEY);
    expect(res.headers.get('location')).toBe('/');
  });

  it.each([
    ['/disconnect', '/?notice=disconnected', 1],
    ['/sign-out', '/', 0],
  ])('%s signs out', async (path, location, calls) => {
    const res = await post(cookieOf(await signIn({ state: 'connected' })), path);
    expect(res.headers.get('location')).toBe(location);
    expect(res.headers.getSetCookie().join()).toContain('Max-Age=0');
    expect(t.links.disconnect).toHaveBeenCalledTimes(calls);
  });
});

describe('health', () => {
  it.each([
    [NOW - 20 * 60_000, 200],
    [NOW - 20 * 60_000 - 1, 503],
    [null, 503],
  ])('last success %s gives %i', async (at, status) => {
    t.health.lastSuccessAt = at;
    expect((await t.app.request('/health')).status).toBe(status);
  });
});

describe('games', () => {
  it('needs a sign-in', async () => {
    expect((await get('', '/games')).headers.get('location')).toBe('/');
    expect((await post('', '/games', { 'e-g1': ':a:' })).headers.get('location')).toBe('/');
    expect(t.store.setEmoji).not.toHaveBeenCalled();
  });
  it('lists games with icons and your emojis', async () => {
    t.store.getEmojis.mockReturnValue(new Map([['g1', { emoji: ':mushroom:', rejected: false }], ['g2', { emoji: ':nope:', rejected: true }]]));
    const body = await (await get(cookieOf(await signIn({ state: 'connected' })), '/games')).text();
    expect(body).toContain('Smash &lt;3');
    expect(body).toContain('src="/games/g1/icon"');
    expect(body).not.toContain('/games/g2/icon');
    expect(body).toContain('value=":mushroom:"');
    expect(body).toContain("slack doesn't have that emoji");
  });
  it('says when there are none yet', async () => {
    t.store.listGames.mockReturnValue([]);
    expect(await (await get(cookieOf(await signIn({ state: 'connected' })), '/games')).text()).toContain('no games yet');
  });
  it('saves only what changed', async () => {
    t.store.getEmojis.mockReturnValue(new Map([['g2', { emoji: ':sword:', rejected: false }]]));
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    const res = await post(cookie, '/games', { 'e-g1': 'mushroom', 'e-g2': ':sword:', 'e-other': ':x:' });
    expect(res.headers.get('location')).toBe('/games?saved=1');
    expect(t.store.setEmoji.mock.calls).toEqual([[KEY, 'g1', ':mushroom:']]);
    expect(await (await get(cookie, '/games?saved=1')).text()).toContain('saved');
  });
  it('goes back to the controller when empty', async () => {
    t.store.getEmojis.mockReturnValue(new Map([['g1', { emoji: ':a:', rejected: false }]]));
    await post(cookieOf(await signIn({ state: 'connected' })), '/games', { 'e-g1': ' ', 'e-g2': ':video_game:' });
    expect(t.store.setEmoji.mock.calls).toEqual([[KEY, 'g1', null]]);
  });
  it('saves nothing if one is wrong, and keeps what was typed', async () => {
    const res = await post(cookieOf(await signIn({ state: 'connected' })), '/games', { 'e-g1': '🍄', 'e-g2': ':ok:' });
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(body).toContain('value="🍄"');
    expect(body).toContain('value=":ok:"');
    expect(body).toContain('use its slack name');
    expect(t.store.setEmoji).not.toHaveBeenCalled();
  });
  it('saves a default emoji and wording', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected', defaultEmojiRejected: true }));
    await post(cookie, '/games', { default: 'fire', wording: 'losing at {game}', 'e-g1': ':video_game:' });
    expect(t.store.updateLink.mock.calls).toEqual([
      [KEY, { defaultEmoji: ':fire:', defaultEmojiRejected: false }], [KEY, { wording: 'losing at {game}' }],
    ]);
    // Kept, as it isn't their default any more.
    expect(t.store.setEmoji.mock.calls).toEqual([[KEY, 'g1', ':video_game:']]);
  });
  it('leaves them alone while searching', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected', defaultEmoji: ':fire:', wording: 'at {game}' }));
    const page = await (await get(cookie, '/games')).text();
    expect(page).toContain('value="at {game}"');
    expect(page).toContain('placeholder=":fire:"');
    expect(await (await get(cookie, '/games?q=smash')).text()).not.toContain('name="wording"');
    await post(cookie, '/games', { q: 'smash', 'e-g1': ':ok:' });
    expect(t.store.updateLink).not.toHaveBeenCalled();
  });
  it('clears them when empty', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected', defaultEmoji: ':fire:', wording: 'at {game}' }));
    await post(cookie, '/games', { default: '', wording: '' });
    expect(t.store.updateLink.mock.calls).toEqual([[KEY, { defaultEmoji: null, defaultEmojiRejected: false }], [KEY, { wording: null }]]);
  });
  it('saves nothing if the wording has no game', async () => {
    const res = await post(cookieOf(await signIn({ state: 'connected' })), '/games', { default: ':ok:', wording: 'gaming', 'e-g1': ':a:' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('id="error-wording"');
    expect(t.store.updateLink).not.toHaveBeenCalled();
    expect(t.store.setEmoji).not.toHaveBeenCalled();
  });
  it('serves icons', async () => {
    const res = await t.app.request('/games/g1/icon');
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toContain('max-age=86400');
    expect((await t.app.request('/games/g2/icon')).status).toBe(404);
  });
  it('shows the emoji on the account page', async () => {
    const playing = { state: 'connected', lastRequested: 'Playing Smash', lastExpiresAt: NOW + 1000 } as const;
    expect(await (await get(cookieOf(await signIn(playing)))).text()).toContain('🎮 <span>change emoji</span>');
    expect(await (await get(cookieOf(await signIn({ ...playing, lastRequestedEmoji: ':mushroom:' })))).text()).toContain(':mushroom: <span>change emoji</span>');
    const url = 'https://emoji.slack-edge.com/T1/mushroom/a.png';
    const res = await get(cookieOf(await signIn({ ...playing, lastRequestedEmoji: ':mushroom:', lastEmojiUrl: url })));
    expect(await res.text()).toContain(`<img class="emoji" src="${url}" alt=":mushroom:" title=":mushroom:"> <span>change emoji</span>`);
    expect(res.headers.get('content-security-policy')).toContain("img-src 'self' data: https://emoji.slack-edge.com https://a.slack-edge.com");
  });

  it('hides and unhides games, but only ones on the page', async () => {
    t.store.getHidden.mockReturnValue(new Set(['g2']));
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    const body = await (await get(cookie, '/games')).text();
    expect(body.indexOf('Zelda')).toBeLessThan(body.indexOf('Smash'));
    expect(body).toMatch(/id="h-g2"[^>]* checked/);
    expect(body).not.toMatch(/id="h-g1"[^>]* checked/);
    await post(cookie, '/games', { 'e-g1': '', 'h-g1': 'on' });
    expect(t.store.setHidden.mock.calls).toEqual([[KEY, 'g1', true]]);
    t.store.setHidden.mockClear();
    await post(cookie, '/games', { 'e-g2': '' });
    expect(t.store.setHidden.mock.calls).toEqual([[KEY, 'g2', false]]);
  });
  describe('with lots of games', () => {
    const many = Array.from({ length: 70 }, (_, i) => ({ id: `g${i}`, name: `Game ${i}`, hasIcon: false }));
    const idsIn = (body: string) => [...body.matchAll(/<input[^>]* id="e-(g\d+)"/g)].map((m) => m[1]);
    let cookie: string;
    beforeEach(async () => {
      t.store.listGames.mockReturnValue([...many, { id: 'g99', name: 'Pokémon Violet', hasIcon: false }]);
      t.store.getEmojis.mockReturnValue(new Map([['g50', { emoji: ':a:', rejected: false }]]));
      cookie = cookieOf(await signIn({ state: 'connected' }));
    });
    const page = async (path: string) => (await get(cookie, path)).text();

    it('shows 30, yours first, then more', async () => {
      const first = await page('/games');
      expect(idsIn(first)).toEqual(['g50', ...many.slice(0, 29).map((g) => g.id)]);
      expect(first).toContain('href="/games?show=60"');
      expect(idsIn(await page('/games?show=60'))).toHaveLength(60);
      const all = await page('/games?show=90');
      expect(idsIn(all)).toHaveLength(71);
      expect(all).not.toContain('show more');
    });
    it('ignores a silly count', async () => {
      for (const show of ['-5', 'x', '0']) expect(idsIn(await page(`/games?show=${show}`))).toHaveLength(30);
    });
    it('searches without caring about case or accents', async () => {
      const body = await page('/games?q=%20pokemon%20');
      expect(idsIn(body)).toEqual(['g99']);
      expect(body).toContain('value="pokemon"');
      expect(await page('/games?q=game')).toContain('href="/games?q=game&amp;show=60"');
      expect(await page('/games?q=%3Cb%3E')).toContain('nothing called "&lt;b&gt;"');
    });
    it('returns to the same place after saving, leaving other games alone', async () => {
      const res = await post(cookie, '/games', { q: 'game', show: '60', 'e-g1': ':b:' });
      expect(res.headers.get('location')).toBe('/games?q=game&show=60&saved=1');
      expect(t.store.setEmoji.mock.calls).toEqual([[KEY, 'g1', ':b:']]);
    });
    it('keeps every game that was on the page when one is wrong', async () => {
      const res = await post(cookie, '/games', { 'e-g69': '🍄', 'e-g3': ':b:' });
      expect(idsIn(await res.text())).toEqual(['g3', 'g69']);
    });
  });
});

describe('navigation', () => {
  it('sends the old playing page to people', async () =>
    expect((await get('', '/playing')).headers.get('location')).toBe('/people'));
  it('marks the page you are on', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    for (const page of ['people', 'history', 'games']) {
      const marked = [...(await (await get(cookie, `/${page}`)).text()).matchAll(/href="([^"]+)" aria-current="page"/g)].map((m) => m[1]);
      expect(marked).toEqual([`/${page}`]);
    }
  });
  it.each([
    [{ slackName: '<Robin', slackAvatarUrl: 'https://a' }, '<img class="face " src="https://a" alt=""><span>&lt;Robin</span>'],
    [{ slackName: '👩‍💻 dev' }, '>👩‍💻</span>'],
    [{ nickname: 'Switchy' }, '>S</span><span>Switchy</span>'],
  ])('shows who you are in the corner: %o', async (patch, part) =>
    expect(await (await get(cookieOf(await signIn({ state: 'connected', ...patch })))).text()).toContain(part));
  it('saves your name when you sign in', async () => {
    t.store.updateLink.mockClear();
    const update = vi.spyOn(t.store.updateLink, 'mockClear').mockReturnValue(t.store.updateLink);
    await signIn();
    update.mockRestore();
    expect(t.store.updateLink).toHaveBeenCalledWith(KEY, { slackName: 'Robin', slackAvatarUrl: 'https://a' });
  });
  it('signs you in even if slack will not say your name', async () => {
    t.slack.getStatus.mockRejectedValue(new Error('down'));
    const res = await signIn();
    expect(res.headers.get('location')).toBe('/');
    expect(cookieOf(res)).toContain('session=');
  });
  it('keeps the switch and disconnecting on their own page', async () => {
    expect((await get('', '/switch')).headers.get('location')).toBe('/');
    const cookie = cookieOf(await signIn({ state: 'connected', nickname: '<b>Robin', codeLast4: '3333' }));
    const text = await (await get(cookie, '/switch')).text();
    for (const part of ['&lt;b&gt;Robin', '3333', 'action="/disconnect"']) expect(text).toContain(part);
    expect(await (await get(cookie)).text()).not.toContain('action="/disconnect"');
  });
  it('sends you to your profile to change sharing', async () => {
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    expect(await (await get(cookie, '/history')).text()).toContain('choose what you share');
    for (const path of ['/playing', '/history']) expect((await post(cookie, path, { show: '1' })).status).toBe(404);
    expect(t.store.updateLink).not.toHaveBeenCalled();
  });
});

it('says so if the status could not be cleared when disconnecting', async () => {
  t.links.disconnect.mockResolvedValue(false);
  const res = await post(cookieOf(await signIn({ state: 'connected' })), '/disconnect');
  expect(res.headers.get('location')).toBe('/?notice=stuck');
  expect(await (await t.app.request('/?notice=stuck')).text()).toContain('clear it yourself');
});

describe('account page', () => {
  const playing = { state: 'connected', lastRequested: 'Playing Smash <3', lastGameId: 'g1', lastExpiresAt: NOW + 1000 } as const;
  const page = async (patch: Partial<Link>) => (await get(cookieOf(await signIn(patch)))).text();

  it('leads with the game', async () => {
    const body = await page(playing);
    expect(body).toMatch(/<h1[^>]*>Smash &lt;3<\/h1>/);
    expect(body).toContain('src="/games/g1/icon"');
    expect(body).toContain('href="/games?q=Smash+%3C3"');
  });
  it('copes without a saved game', async () => {
    const body = await page({ ...playing, lastGameId: null });
    expect(body).toMatch(/<h1[^>]*>Smash &lt;3<\/h1>/);
    expect(body).not.toContain('/icon"');
  });
  it('has nothing to show when idle or paused', async () => {
    for (const patch of [{ ...playing, lastExpiresAt: NOW }, { ...playing, state: 'paused' }] as const) {
      const body = await page(patch);
      expect(body).not.toContain('Smash');
      expect(body).not.toContain('change emoji');
    }
  });
});

describe('history', () => {
  const smash = { id: 'g1', name: 'Smash <3', hasIcon: true };
  const played = (patch: Partial<PlaySession> = {}): HistoryData => ({
    sessions: [{ id: 1, gameId: 'g1', startedAt: NOW - 90 * 60_000, lastSeenAt: NOW - 60_000, endedAt: NOW - 60_000, approximate: false, final: false, game: smash, ...patch }],
    totals: new Map(),
  });
  const page = async (path = '/history', zone = '') => {
    const cookie = cookieOf(await signIn({ state: 'connected' }));
    return get(zone ? `${cookie}; tz=${encodeURIComponent(zone)}` : cookie, path);
  };

  it('needs a sign-in', async () => expect((await t.app.request('/history')).headers.get('location')).toBe('/'));
  it('shows sessions in the saved time zone', async () => {
    t.store.getHistory.mockReturnValue(played());
    const text = await (await page('/history', 'Asia/Tokyo')).text();
    for (const part of ['Smash &lt;3', '15:30 to 16:59', '1h 29m', 'today']) expect(text).toContain(part);
    expect(t.store.getHistory).toHaveBeenCalledWith(KEY, 'owner');
  });
  it('shows a game once a day, with each time it was played', async () => {
    const one = played().sessions[0]!;
    const at = (id: number, minutesAgo: number) => ({ ...one, id, startedAt: NOW - minutesAgo * 60_000, endedAt: NOW - (minutesAgo - 10) * 60_000, lastSeenAt: NOW - (minutesAgo - 10) * 60_000 });
    t.store.getHistory.mockReturnValue({ ...played(), sessions: [at(1, 90), at(2, 60)] });
    const text = await (await page()).text();
    expect(text.match(/class="played"/g)).toHaveLength(1);
    expect(text.match(/class="block"/g)).toHaveLength(2);
    expect(text).toContain('20m');
    // In the same order as the timeline.
    expect(text.indexOf('06:30 to 06:40')).toBeLessThan(text.indexOf('07:00 to 07:10'));
  });
  it('stops a block at midnight', async () => {
    t.store.getHistory.mockReturnValue(played({ startedAt: NOW - 9 * 3_600_000, endedAt: NOW - 7 * 3_600_000, lastSeenAt: NOW - 7 * 3_600_000 }));
    expect(await (await page()).text()).toContain('x="1380" width="60"');
  });
  it.each(['', 'Mars/Base'])('falls back to UTC for "%s"', async (zone) => {
    t.store.getHistory.mockReturnValue(played());
    const text = await (await page('/history', zone)).text();
    expect(text).toContain('06:30 to 07:59');
    expect(text).toContain('utc');
  });
  it('shows a running and an approximate session', async () => {
    t.store.getHistory.mockReturnValue(played({ endedAt: null, approximate: true }));
    const text = await (await page()).text();
    expect(text).toContain('~06:30 to now');
    expect(text).toContain('best guess');
  });
  it('says when there is nothing', async () => expect(await (await page()).text()).toContain('nothing here yet'));
  it('has no page for an unknown game, and survives a bad week', async () => {
    t.store.getHistory.mockReturnValue(played());
    expect((await page('/history?game=nope')).status).toBe(404);
    expect((await page('/history?week=2026-99-99')).status).toBe(200);
  });

  describe('sharing', () => {
    const kim = (patch: Partial<Link> = {}) => t.db.set('U2', link({ userId: 'U2', state: 'connected', slackName: 'Kim', ...patch }));

    it('is off by default and gives the same 404 as nobody', async () => {
      const cookie = cookieOf(await signIn({ state: 'connected' }));
      kim();
      const [off, nobody] = await Promise.all([get(cookie, '/history/U2'), get(cookie, '/history/U9')]);
      expect([off.status, nobody.status]).toEqual([404, 404]);
      expect(await off.text()).toBe(await nobody.text());
      expect(t.store.getHistory).not.toHaveBeenCalled();
    });
    it('shows a shared history without hidden games or controls', async () => {
      const cookie = cookieOf(await signIn({ state: 'connected' }));
      kim({ showHistory: true });
      t.store.getHistory.mockReturnValue(played());
      const text = await (await get(cookie, '/history/U2')).text();
      expect(t.store.getHistory).toHaveBeenCalledWith({ teamId: 'T1', userId: 'U2' }, 'others');
      expect(text).toContain('<a href="/people/U2">Kim</a>');
      expect(text).toContain('/history/U2?game=g1');
      expect(text).not.toContain('name="show"');
      expect((await get(cookie, '/history/U2?game=hidden')).status).toBe(404);
    });
  });
});

describe('profiles', () => {
  const smash = { id: 'g1', name: 'Smash <3', hasIcon: true };
  const DAY = 24 * 60 * 60_000;
  const history = (endedAt = NOW - DAY): HistoryData => ({
    sessions: [{ id: 1, gameId: 'g1', startedAt: endedAt - 90 * 60_000, lastSeenAt: endedAt, endedAt, approximate: false, final: false, game: smash }],
    totals: new Map(),
  });
  const playing = { showPlaying: true, lastGameId: 'g1', lastExpiresAt: NOW + 1000 } as const;
  const kim = (patch: Partial<Link> = {}) => t.db.set('U2', link({ userId: 'U2', state: 'connected', slackName: 'Kim', ...patch }));
  const signedIn = async (patch: Partial<Link> = {}) => cookieOf(await signIn({ state: 'connected', ...patch }));
  const textOf = async (cookie: string, path = '/people/U2') => (await get(cookie, path)).text();

  beforeEach(() => void t.store.getHistory.mockImplementation(() => history()));

  describe('access', () => {
    it('gives the same 404 for someone who shares nothing as for nobody', async () => {
      const cookie = await signedIn();
      kim({ isPublic: true, bio: 'secret' });
      const [off, nobody] = await Promise.all([get(cookie, '/people/U2'), get(cookie, '/people/U9')]);
      expect([off.status, nobody.status]).toEqual([404, 404]);
      expect(await off.text()).toBe(await nobody.text());
    });
    it.each([
      ['nobody', null],
      ['not public', { showPlaying: true, showHistory: true }],
      ['public but sharing nothing', { isPublic: true }],
    ])('sends signed-out people home: %s', async (_, patch) => {
      if (patch) kim(patch);
      const res = await get('', '/people/U2');
      expect([res.status, res.headers.get('location')]).toEqual([302, '/']);
    });
    it('opens a public one without signing in, leaving out the details', async () => {
      kim({ ...playing, showHistory: true, isPublic: true, bio: 'hi' });
      const res = await get('', '/people/U2');
      const text = await res.text();
      expect(res.status).toBe(200);
      expect(res.headers.get('x-robots-tag')).toBe('noindex');
      for (const part of ['Kim', 'hi', 'Smash &lt;3', '1h 30m', 'yesterday']) expect(text).toContain(part);
      for (const part of ['href="/history', 'href="/games"', 'you both play', 'sign out']) expect(text).not.toContain(part);
      expect(text).not.toMatch(/\d\d:\d\d/);
      expect(t.store.getHistory.mock.calls).toEqual([[{ teamId: 'T1', userId: 'U2' }, 'others']]);
      expect((await get('', '/history/U2')).headers.get('location')).toBe('/');
    });
    it('needs a sign-in for the rest', async () => {
      expect((await get('', '/people')).headers.get('location')).toBe('/');
      expect((await post('', '/profile', { bio: 'x' })).headers.get('location')).toBe('/');
      expect(t.store.updateLink).not.toHaveBeenCalled();
    });
  });

  describe('contents', () => {
    it('shows signed-in people everything shared', async () => {
      const cookie = await signedIn();
      kim({ ...playing, showHistory: true, bio: '<i>hi' });
      const text = await textOf(cookie);
      for (const part of ['&lt;i&gt;hi', 'you both play', 'href="/history/U2"', 'data-page="profile"']) expect(text).toContain(part);
      expect(text).not.toContain('action="/profile"');
    });
    it('shows only what they share', async () => {
      const cookie = await signedIn();
      kim(playing);
      const now = await textOf(cookie);
      expect(now).toContain('Smash &lt;3');
      expect(now).not.toContain('most played');
      expect(now).not.toContain('/history/U2');
      expect(t.store.getHistory).not.toHaveBeenCalled();
      kim({ ...playing, showPlaying: false, showHistory: true });
      const past = await textOf(cookie);
      expect(past).toContain('most played');
      expect(past).not.toContain('data-page="profile"');
    });
    it('says when they are not playing, or hid it', async () => {
      const cookie = await signedIn();
      kim({ showPlaying: true });
      expect(await textOf(cookie)).toContain('not playing anything');
      kim(playing);
      t.store.getHidden.mockReturnValue(new Set(['g1']));
      const text = await textOf(cookie);
      expect(text).toContain('not playing anything');
      expect(text).not.toContain('Smash');
    });
    it('copes with no history, and adds the year to old games', async () => {
      const cookie = await signedIn();
      kim({ showHistory: true });
      t.store.getHistory.mockImplementation(() => history(Date.parse('2025-03-04T12:00:00Z')));
      expect(await textOf(cookie)).toContain('tue 4 mar 2025');
      t.store.getHistory.mockImplementation(() => history(Date.parse('2026-12-30T12:00:00Z')));
      expect(await textOf(cookie)).toMatch(/wed 30 dec</);
      t.store.getHistory.mockImplementation(() => ({ sessions: [], totals: new Map() }));
      expect(await textOf(cookie)).toContain('nothing here yet');
    });
  });

  describe('yours', () => {
    it('opens even if you share nothing, and says so', async () => {
      const text = await textOf(await signedIn({ bio: 'hello' }), '/people/U1');
      for (const part of ['only you can see this', 'value="hello"', 'action="/profile"']) expect(text).toContain(part);
      expect(text).not.toContain('most played');
    });
    it('shows what others see', async () => {
      const text = await textOf(await signedIn({ showHistory: true }), '/people/U1');
      expect(text).toContain('most played');
      expect(text).toContain('href="/history"');
      expect(text).not.toContain('you both play');
      expect(t.store.getHistory.mock.calls).toEqual([[KEY, 'others']]);
    });
    it('saves everything at once, with your name if it is missing', async () => {
      const cookie = await signedIn();
      const res = await post(cookie, '/profile', { bio: ' hi\nthere ', playing: 'on', public: 'on' });
      expect(res.headers.get('location')).toBe('/people/U1?saved=1');
      expect(t.store.updateLink.mock.calls).toEqual([[KEY, {
        bio: 'hi there', showPlaying: true, showHistory: false, isPublic: true, slackName: 'Robin', slackAvatarUrl: 'https://a',
      }]]);
    });
    it('does not ask slack for a name it has', async () => {
      const cookie = await signedIn({ slackName: 'Robin' });
      await post(cookie, '/profile', { bio: '', history: 'on' });
      expect(t.slack.getStatus).not.toHaveBeenCalled();
      expect(t.store.updateLink).toHaveBeenCalledWith(KEY, { bio: null, showPlaying: false, showHistory: true, isPublic: false });
    });
    it('stops being public when you share nothing, but keeps your name for you', async () => {
      const cookie = await signedIn({ slackName: 'Robin', showHistory: true, isPublic: true });
      await post(cookie, '/profile', { bio: 'hi', public: 'on' });
      expect(t.store.updateLink).toHaveBeenCalledWith(KEY, {
        bio: 'hi', showPlaying: false, showHistory: false, isPublic: false,
      });
    });
    it('keeps what was typed if the bio is too long', async () => {
      const cookie = await signedIn();
      const res = await post(cookie, '/profile', { bio: 'x'.repeat(161), history: 'on' });
      const text = await res.text();
      expect(res.status).toBe(422);
      expect(text).toContain('x'.repeat(161));
      expect(text).toMatch(/name="history"\s+checked/);
      expect(t.store.updateLink).not.toHaveBeenCalled();
      expect((await post(cookie, '/profile', { bio: '🎮'.repeat(160) })).status).toBe(303);
    });
    it('changes nothing if slack is down', async () => {
      const cookie = await signedIn();
      t.slack.getStatus.mockRejectedValue(new Error('down'));
      expect((await post(cookie, '/profile', { bio: 'hi', history: 'on' })).status).toBe(502);
      expect(t.store.updateLink).not.toHaveBeenCalled();
    });
  });

  it('lists people, with yours at the top', async () => {
    t.store.listPeople.mockReturnValue([
      { userId: 'U2', name: '<b>Kim', avatarUrl: null, game: smash }, { userId: 'U1', name: 'Robin', avatarUrl: null, game: null },
    ]);
    const text = await textOf(await signedIn(), '/people');
    for (const part of ['&lt;b&gt;Kim', 'href="/people/U2"', 'Smash &lt;3', 'data-page="people"']) expect(text).toContain(part);
    expect(text).not.toContain('Robin');
    expect(t.store.listPeople).toHaveBeenCalledWith('T1', NOW);
  });
});

describe('api', () => {
  const call = (path: string, apiKey?: string, cookie = '') =>
    t.app.request(path, { headers: { cookie, ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) } });
  const makeKey = async (cookie: string) => /nss_[\w-]{43}/.exec(await (await post(cookie, '/api/key')).text())![0];
  const signedIn = async (patch: Partial<Link> = {}) => cookieOf(await signIn({ state: 'connected', slackToken: 'xoxp-secret', ...patch }));

  it('needs a key, not a cookie', async () => {
    const cookie = await signedIn();
    for (const path of ['/api/me', '/api/me/history']) {
      for (const res of [await call(path), await call(path, 'nss_wrong'), await call(path, undefined, cookie)]) {
        expect(res.status).toBe(401);
        expect(res.headers.get('www-authenticate')).toBe('Bearer');
        expect(await res.json()).toEqual({ error: 'missing or wrong api key' });
      }
    }
    expect(t.store.getHistory).not.toHaveBeenCalled();
  });

  it('shows a key once and stores only its hash', async () => {
    const cookie = await signedIn();
    const apiKey = await makeKey(cookie);
    expect(t.store.setApiKey.mock.calls[0]![1]).toMatch(/^[0-9a-f]{64}$/);
    const text = await (await get(cookie, '/api')).text();
    expect(text).toContain('you have an api key');
    expect(text).not.toContain(apiKey);
  });

  it('stops old keys when replaced or deleted', async () => {
    const cookie = await signedIn();
    const first = await makeKey(cookie);
    const second = await makeKey(cookie);
    expect((await call('/api/me', first)).status).toBe(401);
    expect((await call('/api/me', second)).status).toBe(200);
    await post(cookie, '/api/key/delete');
    expect((await call('/api/me', second)).status).toBe(401);
  });

  it('needs signing in to manage keys', async () => {
    for (const res of [await get('', '/api'), await post('', '/api/key'), await post('', '/api/key/delete')]) {
      expect(res.headers.get('location')).toBe('/');
    }
    expect(t.store.setApiKey).not.toHaveBeenCalled();
    expect(t.store.deleteApiKey).not.toHaveBeenCalled();
  });

  it("returns the owner's account without the slack token", async () => {
    const apiKey = await makeKey(await signedIn({
      nsaId: 'n1', nickname: 'Robin', bio: 'hi', lastRequested: 'Playing Smash <3', lastGameId: 'g1', lastExpiresAt: NOW + 1000,
      savedText: 'Lunch', savedEmoji: ':pizza:',
    }));
    t.db.set('U2', link({ userId: 'U2', nickname: 'Kim' }));
    t.store.getEmojis.mockReturnValue(new Map([['g1', { emoji: ':star:', rejected: false }]]));
    t.store.getHidden.mockReturnValue(new Set(['g1']));
    const res = await call('/api/me', apiKey);
    const text = await res.text();
    expect(res.headers.get('cache-control')).toBe('no-store');
    for (const secret of ['xoxp-secret', 'Kim']) expect(text).not.toContain(secret);
    const game = { id: 'g1', name: 'Smash <3', iconUrl: `${BASE}/games/g1/icon` };
    expect(JSON.parse(text)).toMatchObject({
      slack: {
        userId: 'U1', status: { text: 'Playing Smash <3', expiresAt: new Date(NOW + 1000).toISOString() },
        savedStatus: { text: 'Lunch', emoji: ':pizza:', expiresAt: null },
      },
      switch: { state: 'connected', accountId: 'n1', nickname: 'Robin' },
      profile: { bio: 'hi', isPublic: false },
      playing: game,
      gameSettings: [{ game, emoji: ':star:', hidden: true }],
    });
  });

  it('returns all history, newest first', async () => {
    const apiKey = await makeKey(await signedIn());
    const game = { id: 'g1', name: 'Smash <3', hasIcon: true };
    const base = { gameId: 'g1', game, approximate: false, final: false };
    t.store.getHistory.mockReturnValue({
      sessions: [
        { ...base, id: 1, startedAt: NOW - 7_200_000, lastSeenAt: NOW - 3_600_000, endedAt: NOW - 3_600_000 },
        { ...base, id: 2, startedAt: NOW - 600_000, lastSeenAt: NOW, endedAt: null },
      ],
      totals: new Map([['g1', { minutes: 300, firstPlayedAt: null }], ['g2', { minutes: null, firstPlayedAt: null }]]),
    });
    const body = await (await call('/api/me/history', apiKey)).json();
    expect(t.store.getHistory).toHaveBeenCalledWith(expect.objectContaining(KEY), 'owner');
    expect(body).toMatchObject({
      games: [{ game: { id: 'g1' }, minutes: 300, sinceRecording: false }, { game: { id: 'g2' }, minutes: 0, sinceRecording: true }],
      sessions: [{ minutes: 10, endedAt: null }, { minutes: 60, endedAt: new Date(NOW - 3_600_000).toISOString() }],
    });
  });

  it('shows when the key was made and last used', async () => {
    const cookie = `${await signedIn()}; tz=Europe/Stockholm`;
    const apiKey = await makeKey(cookie);
    const page = async () => (await get(cookie, '/api')).text();
    expect(await page()).toMatch(/made<\/dt><dd>15 jan 2027, 09:00<[^]*last used<\/dt><dd>never</);
    t.clock.now += 60_000;
    await call('/api/me', 'nss_wrong');
    expect(await page()).toContain('<dd>never</dd>');
    await call('/api/me', apiKey);
    expect(await page()).toContain('last used</dt><dd>15 jan 2027, 09:01<');
  });

  it('limits each person, even with a new key', async () => {
    const cookie = await signedIn();
    const first = await makeKey(cookie);
    for (let i = 0; i < 60; i++) expect((await call('/api/me', first)).status).toBe(200);
    const apiKey = await makeKey(cookie);
    const res = await call('/api/me/history', apiKey);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(t.store.getHistory).not.toHaveBeenCalled();

    t.db.set('U2', link({ userId: 'U2' }));
    t.store.setApiKey({ userId: 'U2' }, hashApiKey('nss_other'), NOW);
    expect((await call('/api/me', 'nss_other')).status).toBe(200);

    t.clock.now += 60_000;
    expect((await call('/api/me', apiKey)).status).toBe(200);
  });

  it('answers errors in json', async () => {
    expect(await (await call('/api/nope')).json()).toEqual({ error: 'not found' });
    const apiKey = await makeKey(await signedIn());
    t.store.getHistory.mockImplementation(() => { throw new Error('xoxp-leak'); });
    const res = await call('/api/me/history', apiKey);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'something went wrong' });
  });
});

describe('emoji picker', () => {
  const blobcat = { name: 'blobcat', url: 'https://emoji.slack-edge.com/T1/blobcat/a.png' };
  const ask = async (cookie: string, query: string) => (await get(cookie, `/emojis?${query}`)).json();

  it('needs a sign-in', async () => {
    expect((await get('', '/emojis?q=cat')).status).toBe(401);
    expect(t.slack.listEmojis).not.toHaveBeenCalled();
  });
  it('searches custom and standard ones, best first, asking Slack once', async () => {
    const cookie = cookieOf(await signIn());
    const { emojis, complete } = await ask(cookie, 'q=cat');
    expect(complete).toBe(true);
    expect(emojis).toHaveLength(8);
    expect(emojis[0]).toEqual({ name: 'cat', char: '🐱' });
    expect((await ask(cookie, 'q=blob')).emojis).toEqual([blobcat]);
    expect(t.slack.listEmojis).toHaveBeenCalledTimes(1);
  });
  it('looks up exact names, following aliases', async () => {
    const { emojis } = await ask(cookieOf(await signIn()), 'names=cat-alias,shroom,nope');
    expect(emojis).toEqual([{ ...blobcat, name: 'cat-alias' }, { name: 'shroom', char: '🍄' }]);
  });
  it('still has standard ones without the permission, until they sign in again', async () => {
    t.slack.listEmojis.mockRejectedValueOnce(new SlackMissingScope('emoji.list'));
    const cookie = cookieOf(await signIn());
    for (let i = 0; i < 2; i++) {
      expect(await ask(cookie, 'names=mushroom,blobcat')).toEqual({ emojis: [{ name: 'mushroom', char: '🍄' }], complete: false, needsSignIn: true });
    }
    expect(t.slack.listEmojis).toHaveBeenCalledTimes(1);
    expect(await ask(cookieOf(await signIn()), 'names=blobcat')).toEqual({ emojis: [blobcat], complete: true, needsSignIn: false });
  });
  it('keeps the old list if Slack fails later', async () => {
    const cookie = cookieOf(await signIn());
    await ask(cookie, 'q=blob');
    t.clock.now += 2 * 3_600_000;
    t.slack.listEmojis.mockRejectedValueOnce(new Error('down'));
    expect(await ask(cookie, 'q=blob')).toEqual({ emojis: [blobcat], complete: true, needsSignIn: false });
  });
});

describe('admin', () => {
  const secrets = { lastRequested: 'Playing Secret Game', lastGameId: 'g1', lastExpiresAt: NOW + 1000, savedText: 'At the dentist', slackToken: 'xoxp-kim' } as const;
  const kim = (patch: Partial<Link> = {}) => t.db.set('U2', link({ userId: 'U2', state: 'connected', slackName: '<b>Kim', lastStatusAt: NOW - 7_200_000, ...secrets, ...patch }));
  const asKim = async () => {
    t.slack.exchangeCode.mockResolvedValue({ teamId: 'T1', userId: 'U2', token: 'x' });
    const cookie = cookieOf(await signIn());
    kim();
    return cookie;
  };

  it('looks missing to everyone else', async () => {
    const cookie = await asKim();
    for (const who of ['', cookie]) {
      for (const res of [await get(who, '/admin'), await post(who, '/admin/disconnect', { user: 'U1' })]) {
        expect(res.status).toBe(404);
        expect(await res.text()).toContain('page not found');
      }
    }
    expect(t.links.disconnect).not.toHaveBeenCalled();
    expect(await (await get(cookie, '/games')).text()).not.toContain('/admin');
  });
  it('shows health and people, but nothing private', async () => {
    const cookie = cookieOf(await signIn({ state: 'paused', slackName: 'Robin' }));
    kim();
    const body = await (await get(cookie, '/admin')).text();
    for (const part of ['everything is working', '2 in total: 1 connected, 1 paused', '&lt;b&gt;Kim', 'status updated 2 hours ago', 'update until they resume', '1 hour ago']) {
      expect(body).toContain(part);
    }
    for (const secret of ['Secret Game', 'Smash', 'dentist', 'xoxp']) expect(body).not.toContain(secret);
    expect(await (await get(cookie, '/games')).text()).toContain('href="/admin"');
  });
  it('says what is wrong', async () => {
    const cookie = cookieOf(await signIn());
    Object.assign(t.health, { nintendoError: 'TimeoutError', retryAt: NOW + 240_000, slackPausedUntil: NOW + 30_000 });
    const body = await (await get(cookie, '/admin')).text();
    expect(body).not.toContain('everything is working');
    for (const part of ['trying again in 4 minutes (TimeoutError)', 'limiting us for another 30 seconds']) expect(body).toContain(part);
  });
  it('finds someone by name', async () => {
    const cookie = cookieOf(await signIn({ slackName: 'Robin' }));
    kim();
    const body = await (await get(cookie, '/admin?q=KIM')).text();
    expect(body).toContain('value="U2"');
    expect(body).not.toContain('value="U1"');
    expect(await (await get(cookie, '/admin?q=zed')).text()).toContain('nobody called');
  });
  it.each([[true, 'disconnected'], [false, 'stuck']])('disconnects someone (cleared: %s)', async (cleared, notice) => {
    const cookie = cookieOf(await signIn());
    kim();
    t.links.disconnect.mockResolvedValue(cleared);
    const res = await post(cookie, '/admin/disconnect', { user: 'U2' });
    expect(t.links.disconnect.mock.calls).toEqual([[{ teamId: 'T1', userId: 'U2' }]]);
    expect(res.headers.get('location')).toBe(`/admin?notice=${notice}`);
  });
  it('needs the request to come from this site', async () => {
    const cookie = cookieOf(await signIn());
    kim();
    expect((await post(cookie, '/admin/disconnect', { user: 'U2' }, 'https://evil.example')).status).toBe(403);
    expect(t.links.disconnect).not.toHaveBeenCalled();
  });
  it('handles someone already gone, and disconnecting yourself', async () => {
    const cookie = cookieOf(await signIn());
    expect((await post(cookie, '/admin/disconnect', { user: 'U9' })).headers.get('location')).toBe('/admin?notice=gone');
    expect(t.links.disconnect).not.toHaveBeenCalled();
    expect((await post(cookie, '/admin/disconnect', { user: 'U1' })).headers.get('location')).toBe('/?notice=disconnected');
  });
});
