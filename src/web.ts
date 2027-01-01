import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { html } from 'hono/html';
import { secureHeaders } from 'hono/secure-headers';
import { assets } from './assets.js';
import { buildHistory, createZone } from './history.js';
import { historyPage } from './history-page.js';
import { buildProfile, cleanBio, hasProfile, MAX_BIO, playingNow } from './profile.js';
import { peoplePage, profilePage, type Settings } from './profile-page.js';
import {
  accountPage, codePage, confirmPage, PAGE_SIZE, emojiErrors, errorPage, gamesPage, gamesUrl, layout, playingPage, messages, notices, profileUrl, signedOutPage, waitingPage, type Html,
} from './pages.js';
import { IMAGE_HOSTS } from './slack.js';
import { EMOJI, normalizeEmoji } from './status.js';
import type { Config, Link, Links, NintendoApi, SlackApi, Store, UserKey, Worker } from './types.js';

const MINUTE = 60_000;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const STATE_SECONDS = 10 * 60;
const MAX_LOOKUPS = 10;
const LOOKUP_WINDOW = 60 * MINUTE;
const BOT_CODE_WAIT = 3000;
const UNHEALTHY_AFTER = 20 * MINUTE;

const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax', prefix: 'host' } as const;

export interface WebDeps {
  config: Pick<Config, 'baseUrl' | 'sessionSecret' | 'slackTeamId' | 'sourceUrl'>;
  store: Pick<Store, 'getLink' | 'saveSignIn' | 'listGames' | 'getIcon' | 'getEmojis' | 'setEmoji' | 'getHidden' | 'setHidden' | 'updateLink' | 'listPlaying' | 'getGame' | 'getHistory' | 'listPeople'>;
  slack: Pick<SlackApi, 'authorizeUrl' | 'exchangeCode' | 'revoke' | 'getStatus'>;
  nintendo: Pick<NintendoApi, 'botFriendCode'>;
  links: Omit<Links, 'endStatus'>;
  worker: Pick<Worker, 'health'>;
  now?: () => number;
}

export function createWeb({ config, store, slack, nintendo, links, worker, now = Date.now }: WebDeps): Hono {
  const app = new Hono();
  const origin = new URL(config.baseUrl).origin;
  const lookups = new Map<string, number[]>();
  let botCode: string | null = null;

  const render = (
    c: Context, title: string, content: Html,
    o: { status?: 200 | 400 | 403 | 404 | 422 | 429 | 500 | 502 | 503; signedIn?: boolean; refresh?: boolean } = {},
  ) => c.html(layout({ title, sourceUrl: config.sourceUrl, signedIn: o.signedIn, refresh: o.refresh }, content), o.status ?? 200);

  const renderCode = (c: Context, status: 422 | 429 | 503, error: Html, code?: string) =>
    render(c, 'friend code', codePage({ error, code }), { status, signedIn: true });

  const renderNotFound = (c: Context) => render(c, 'not found', errorPage('404', html`there's nothing here`), { status: 404 });

  function zoneOf(c: Context) {
    const theirs = createZone(getCookie(c, 'tz') ?? '');
    return { zone: theirs ?? createZone('UTC')!, zoneKnown: theirs !== null };
  }

  function renderHistory(c: Context, owner: Link, viewer: Link) {
    const isOwn = owner.userId === viewer.userId;
    const { zone, zoneKnown } = zoneOf(c);
    const view = buildHistory(store.getHistory(keyOf(owner), isOwn ? 'owner' : 'others'), {
      now: now(), zone, week: c.req.query('week'), gameId: c.req.query('game'),
    });
    if (!view) return renderNotFound(c);
    const name = isOwn ? null : owner.slackName ?? 'someone';
    return render(c, name ? `${name}'s history` : 'history', historyPage({
      view, zone, zoneKnown, now: now(), owner: name, userId: owner.userId,
      basePath: isOwn ? '/history' : `/history/${encodeURIComponent(owner.userId)}`,
    }), { signedIn: true });
  }

  /** Check they may see it first. No viewer means they're signed out. */
  function renderProfile(c: Context, owner: Link, viewer: Link | null, { saved, typed }: { saved?: boolean; typed?: Settings } = {}) {
    const isOwn = owner.userId === viewer?.userId;
    const { zone } = zoneOf(c);
    const gameId = playingNow(owner, store.getHidden(keyOf(owner)), now());
    const profile = owner.showHistory
      ? buildProfile(store.getHistory(keyOf(owner), 'others'), {
          now: now(), zone, viewer: viewer && !isOwn ? store.getHistory(keyOf(viewer), 'others') : null,
        })
      : null;
    const name = owner.slackName ?? (isOwn ? 'your profile' : 'someone');
    // Public links are for people they gave it to, not search engines.
    c.header('X-Robots-Tag', 'noindex');
    return render(c, name, profilePage({
      name, avatarUrl: owner.slackAvatarUrl, bio: owner.bio, profile, today: zone.dateOf(now()),
      playing: owner.showPlaying ? { game: gameId ? store.getGame(gameId) : null } : null,
      historyUrl: !viewer || !owner.showHistory ? null : isOwn ? '/history' : `/history/${encodeURIComponent(owner.userId)}`,
      settings: isOwn ? { ...settingsOf(typed ?? owner), isShared: hasProfile(owner), tooLong: typed !== undefined, saved: saved ?? false } : null,
    }), { signedIn: viewer !== null, status: typed ? 422 : 200 });
  }

  async function currentLink(c: Context): Promise<Link | null> {
    const value = await getSignedCookie(c, config.sessionSecret, 'session', 'host');
    if (!value) return null;
    const [teamId, userId, expires] = value.split('.');
    if (!teamId || !userId || !(Number(expires) > now())) return null;
    return store.getLink({ teamId, userId });
  }

  function allowLookup({ teamId, userId }: UserKey): boolean {
    const id = `${teamId}.${userId}`;
    const recent = (lookups.get(id) ?? []).filter((at) => at > now() - LOOKUP_WINDOW);
    const allowed = recent.length < MAX_LOOKUPS;
    if (allowed) recent.push(now());
    lookups.set(id, recent);
    return allowed;
  }

  let fetching: Promise<string | null> | null = null;
  const getBotCode = () => {
    if (botCode) return botCode;
    fetching ??= nintendo.botFriendCode()
      .then((code) => (botCode = code), () => null)
      .finally(() => (fetching = null));
    return Promise.race([fetching, sleep(BOT_CODE_WAIT, null, { ref: false })]);
  };

  app.use(secureHeaders({
    // 'no-referrer' would send "Origin: null" on our own forms.
    referrerPolicy: 'same-origin',
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      styleSrc: ["'self'"],
      fontSrc: ["'self'"],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', ...IMAGE_HOSTS],
      formAction: ["'self'"],
      baseUri: ["'none'"],
      frameAncestors: ["'none'"],
    },
  }));

  app.get('/assets/:name', (c) => {
    const name = c.req.param('name');
    const asset = Object.hasOwn(assets, name) ? assets[name] : undefined;
    if (!asset) return c.notFound();
    return c.body(asset.body, 200, { 'Content-Type': asset.type, 'Cache-Control': 'public, max-age=31536000, immutable' });
  });

  app.use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method === 'POST' && c.req.header('origin') !== origin) {
      return render(c, 'blocked', errorPage('blocked that', html`it didn't come from this site. go back and try again`), { status: 403 });
    }
    await next();
  });

  app.get('/health', (c) => {
    const { lastSuccessAt } = worker.health();
    const ok = lastSuccessAt !== null && now() - lastSuccessAt <= UNHEALTHY_AFTER;
    return c.json({ ok }, ok ? 200 : 503);
  });

  app.get('/', async (c) => {
    const link = await currentLink(c);
    if (!link) {
      const notice = c.req.query('notice') ?? '';
      return render(c, 'switch status for slack', signedOutPage(Object.hasOwn(notices, notice) ? notices[notice] : undefined));
    }
    if (link.state === 'new') return render(c, 'friend code', codePage(), { signedIn: true });
    if (link.state === 'waiting') {
      return render(c, 'add the bot', waitingPage(await getBotCode()), { signedIn: true, refresh: true });
    }
    return render(c, 'your account', accountPage(link, link.lastGameId ? store.getGame(link.lastGameId) : null, now()), { signedIn: true });
  });

  app.get('/slack/start', async (c) => {
    const state = randomBytes(24).toString('base64url');
    await setSignedCookie(c, 'state', state, config.sessionSecret, { ...cookieOptions, maxAge: STATE_SECONDS });
    return c.redirect(slack.authorizeUrl(state));
  });

  app.get('/slack/callback', async (c) => {
    if (c.req.query('error')) return c.redirect('/?notice=declined');

    const expected = await getSignedCookie(c, config.sessionSecret, 'state', 'host');
    const code = c.req.query('code');
    deleteCookie(c, 'state', cookieOptions);
    if (!expected || !code || c.req.query('state') !== expected) {
      return render(c, 'sign in expired', errorPage('that sign in expired', html`go back and sign in again`), { status: 400 });
    }

    let user: Awaited<ReturnType<SlackApi['exchangeCode']>>;
    try {
      user = await slack.exchangeCode(code);
    } catch {
      return render(c, 'slack broke', errorPage("slack didn't sign you in", html`no idea why, try again in a minute`), { status: 502 });
    }

    const key = { teamId: user.teamId, userId: user.userId };
    if (key.teamId !== config.slackTeamId) {
      await slack.revoke(user.token).catch(() => {});
      return render(c, 'wrong slack', errorPage('wrong slack', html`this only works on the hack club slack. pick that one when you sign in`), { status: 403 });
    }

    store.saveSignIn(key, user.token);
    const session = `${key.teamId}.${key.userId}.${now() + SESSION_SECONDS * 1000}`;
    await setSignedCookie(c, 'session', session, config.sessionSecret, { ...cookieOptions, maxAge: SESSION_SECONDS });
    return c.redirect('/');
  });

  app.post('/link/lookup', async (c) => {
    const link = await currentLink(c);
    if (link?.state !== 'new') return c.redirect('/', 303);

    const input = (await c.req.parseBody())['code'];
    const code = typeof input === 'string' ? input.trim().slice(0, 40) : '';
    if (!allowLookup(link)) return renderCode(c, 429, messages.limited, code);

    try {
      const result = await links.lookup(keyOf(link), code);
      if (!result.ok) return renderCode(c, 422, messages[result.reason], code);
      return render(c, 'is this you?', confirmPage(result.user.nickname), { signedIn: true });
    } catch {
      return renderCode(c, 503, messages.nintendoDown, code);
    }
  });

  app.post('/link/confirm', async (c) => {
    const link = await currentLink(c);
    if (link?.state !== 'new') return c.redirect('/', 303);
    try {
      const result = await links.confirm(keyOf(link));
      return result === 'ok' ? c.redirect('/', 303) : renderCode(c, 422, messages[result]);
    } catch {
      return renderCode(c, 503, messages.nintendoDown);
    }
  });

  const actions = [
    ['/link/cancel', 'cancel', 'waiting'],
    ['/pause', 'pause', 'connected'],
    ['/resume', 'resume', 'paused'],
  ] as const;
  for (const [path, method, state] of actions) {
    app.post(path, async (c) => {
      const link = await currentLink(c);
      if (link?.state === state) await links[method](keyOf(link));
      return c.redirect('/', 303);
    });
  }

  app.get('/playing', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/');
    const people = store.listPlaying(link.teamId, now());
    return render(c, 'playing now', playingPage(people, link.userId), { signedIn: true });
  });

  app.get('/history', async (c) => {
    const link = await currentLink(c);
    return link ? renderHistory(c, link, link) : c.redirect('/');
  });

  app.get('/history/:userId', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/');
    const userId = c.req.param('userId');
    if (userId === link.userId) return c.redirect('/history');
    const owner = store.getLink({ teamId: link.teamId, userId });
    return owner?.showHistory ? renderHistory(c, owner, link) : renderNotFound(c);
  });

  app.get('/people', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/');
    const people = store.listPeople(link.teamId, now()).filter((p) => p.userId !== link.userId);
    return render(c, 'people', peoplePage(people, link.userId), { signedIn: true });
  });

  app.get('/people/:userId', async (c) => {
    const viewer = await currentLink(c);
    const userId = c.req.param('userId');
    if (viewer?.userId === userId) return renderProfile(c, viewer, viewer, { saved: c.req.query('saved') === '1' });
    const owner = store.getLink({ teamId: viewer?.teamId ?? config.slackTeamId, userId });
    if (owner && hasProfile(owner) && (viewer || owner.isPublic)) return renderProfile(c, owner, viewer);
    return viewer ? renderNotFound(c) : c.redirect('/');
  });

  app.post('/profile', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/', 303);
    const body = await c.req.parseBody();
    const bio = cleanBio(typeof body.bio === 'string' ? body.bio : '');
    const choices = { showPlaying: body.playing === 'on', showHistory: body.history === 'on' };
    const shares = choices.showPlaying || choices.showHistory;
    if ([...bio].length > MAX_BIO) {
      return renderProfile(c, link, link, { typed: { ...choices, bio, isPublic: body.public === 'on' } });
    }

    let who = {};
    if (!shares) who = { slackName: null, slackAvatarUrl: null };
    else if (!link.slackName) {
      try {
        const { name, avatarUrl } = await slack.getStatus(link.slackToken);
        who = { slackName: name ?? null, slackAvatarUrl: avatarUrl ?? null };
      } catch {
        return render(c, 'slack broke', errorPage("couldn't get your name from slack", html`nothing was saved. try again in a minute`), { status: 502, signedIn: true });
      }
    }
    store.updateLink(keyOf(link), { bio: bio || null, ...choices, isPublic: shares && body.public === 'on', ...who });
    return c.redirect(`${profileUrl(link.userId)}?saved=1`, 303);
  });

  app.get('/games', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/');
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    const show = showOf(c.req.query('show'));
    const emojis = store.getEmojis(keyOf(link));
    const found = store.listGames().filter((game) => searchable(game.name).includes(searchable(q)));
    const hidden = store.getHidden(keyOf(link));
    // Theirs first. Otherwise the order stays.
    const isTheirs = ({ id }: { id: string }) => Number(emojis.has(id) || hidden.has(id));
    found.sort((a, b) => isTheirs(b) - isTheirs(a));
    const games = found.slice(0, show).map((game) => {
      const choice = emojis.get(game.id);
      return { ...game, hidden: hidden.has(game.id), emoji: choice?.emoji ?? '', error: choice?.rejected ? emojiErrors.rejected : undefined };
    });
    const saved = c.req.query('saved') === '1';
    return render(c, 'games', gamesPage({ games, q, show, hasMore: found.length > show, saved }), { signedIn: true });
  });

  app.post('/games', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/', 303);
    const key = keyOf(link);
    const body = await c.req.parseBody();
    const emojis = store.getEmojis(key);
    const hiddenBefore = store.getHidden(key);
    const hiddenChanges: [gameId: string, hidden: boolean][] = [];
    const changes: [gameId: string, emoji: string | null][] = [];
    let valid = true;

    const games = store.listGames().flatMap((game) => {
      const input = body[`e-${game.id}`];
      if (typeof input !== 'string') return [];
      const before = emojis.get(game.id)?.emoji ?? '';
      const typed = input.trim();
      const hidden = body[`h-${game.id}`] === 'on';
      if (hidden !== hiddenBefore.has(game.id)) hiddenChanges.push([game.id, hidden]);
      const emoji = typed ? normalizeEmoji(typed) : EMOJI;
      if (!emoji) {
        valid = false;
        return { ...game, hidden, emoji: typed, error: emojiErrors.invalid };
      }
      const after = emoji === EMOJI ? '' : emoji;
      if (after !== before) changes.push([game.id, after || null]);
      return { ...game, hidden, emoji: typed };
    });
    const q = typeof body.q === 'string' ? body.q.slice(0, 100) : '';
    const show = showOf(body.show);
    if (!valid) return render(c, 'games', gamesPage({ games, q, show, hasMore: false }), { status: 422, signedIn: true });

    for (const [gameId, emoji] of changes) store.setEmoji(key, gameId, emoji);
    for (const [gameId, hidden] of hiddenChanges) store.setHidden(key, gameId, hidden);
    return c.redirect(gamesUrl(q, show, true), 303);
  });

  app.get('/games/:id/icon', (c) => {
    const icon = store.getIcon(c.req.param('id'));
    if (!icon) return c.notFound();
    return c.body(new Uint8Array(icon.body), 200, { 'Content-Type': icon.type, 'Cache-Control': 'public, max-age=86400' });
  });

  app.post('/disconnect', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/', 303);
    const cleared = await links.disconnect(keyOf(link));
    deleteCookie(c, 'session', cookieOptions);
    return c.redirect(cleared ? '/?notice=disconnected' : '/?notice=stuck', 303);
  });

  app.post('/sign-out', (c) => {
    deleteCookie(c, 'session', cookieOptions);
    return c.redirect('/', 303);
  });

  app.notFound(renderNotFound);

  app.onError((err, c) => {
    // Name only: messages can include tokens.
    console.error('Request failed:', c.req.method, c.req.path, err.name);
    return render(c, 'error', errorPage('something broke', html`try again in a minute`), { status: 500 });
  });

  return app;
}

const keyOf = ({ teamId, userId }: UserKey): UserKey => ({ teamId, userId });
const settingsOf = ({ bio, showPlaying, showHistory, isPublic }: Settings): Settings => ({ bio, showPlaying, showHistory, isPublic });
const showOf = (value: unknown) => Math.max(PAGE_SIZE, Math.floor(Number(value)) || 0);
/** So "pokemon" finds "Pokémon". */
const searchable = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
