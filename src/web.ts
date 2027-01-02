import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { html } from 'hono/html';
import { secureHeaders } from 'hono/secure-headers';
import { adminNameOf, adminNotices, adminPage } from './admin-page.js';
import { accountJson, createApiKey, hashApiKey, historyJson } from './api.js';
import { apiPage } from './api-page.js';
import { assets } from './assets.js';
import { createEmojis } from './emojis.js';
import { buildHistory, createZone } from './history.js';
import { historyPage } from './history-page.js';
import { artId } from './icons.js';
import { buildProfile, cleanBio, collection, hasProfile, MAX_BIO, playingNow } from './profile.js';
import { peoplePage, profilePage, type Settings } from './profile-page.js';
import {
  codePage, confirmPage, emojiErrors, errorPage, gamesPage, gamesUrl, homePage, layout, messages, notices, PAGE_SIZE, profileUrl,
  shownStatus, signedOutPage, switchNotices, switchPage, titleOf, waitingPage, wordingError, type GameSettings, type Html, type LayoutOptions,
} from './pages.js';
import { IMAGE_HOSTS } from './slack.js';
import { cleanWording, EMOJI, normalizeEmoji } from './status.js';
import type { Config, Link, Links, NintendoApi, SlackApi, Store, UserKey, Worker } from './types.js';

const MINUTE = 60_000;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const STATE_SECONDS = 10 * 60;
/** Starts the state when they're changing Slack account. */
const MOVE = 'move.';
const MAX_LOOKUPS = 10;
const LOOKUP_WINDOW = 60 * MINUTE;
const MAX_API_CALLS = 60;
const BOT_CODE_WAIT = 3000;
const UNHEALTHY_AFTER = 20 * MINUTE;

const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax', prefix: 'host' } as const;

export interface WebDeps {
  config: Pick<Config, 'baseUrl' | 'sessionSecret' | 'slackTeamId' | 'sourceUrl' | 'adminUserIds'>;
  store: Pick<Store, 'getLink' | 'listLinks' | 'saveSignIn' | 'listGames' | 'getIcon' | 'hasArt' | 'getArt' | 'getEmojis' | 'setEmoji' | 'getHidden' | 'setHidden' | 'updateLink' | 'getGame' | 'getHistory' | 'listPeople' | 'setApiKey' | 'deleteApiKey' | 'getApiKey' | 'markApiKeyUsed' | 'getLinkByApiKey'>;
  slack: Pick<SlackApi, 'authorizeUrl' | 'exchangeCode' | 'revoke' | 'getStatus' | 'listEmojis'>;
  nintendo: Pick<NintendoApi, 'botFriendCode'>;
  links: Omit<Links, 'endStatus'>;
  worker: Pick<Worker, 'health'>;
  lastBackupAt: () => number | null;
  now?: () => number;
}

export function createWeb({ config, store, slack, nintendo, links, worker, lastBackupAt, now = Date.now }: WebDeps): Hono {
  const app = new Hono();
  const origin = new URL(config.baseUrl).origin;
  const allowLookup = createLimit(MAX_LOOKUPS, LOOKUP_WINDOW, now);
  const allowApiCall = createLimit(MAX_API_CALLS, MINUTE, now);
  const startedAt = now();
  const isAdmin = ({ teamId, userId }: UserKey) => teamId === config.slackTeamId && config.adminUserIds.includes(userId);
  const emojiList = createEmojis(slack, now);
  let botCode: string | null = null;

  const render = (
    c: Context, title: string, content: Html,
    { status = 200, user = null, ...o }: Partial<Pick<LayoutOptions, 'user' | 'page' | 'width' | 'refresh'>>
      & { status?: 200 | 400 | 403 | 404 | 422 | 429 | 500 | 502 | 503 } = {},
  ) => c.html(layout({ title, sourceUrl: config.sourceUrl, user, isAdmin: user !== null && isAdmin(user), ...o }, content), status);

  const renderCode = (c: Context, user: Link, status: 422 | 429 | 503, error: Html, code?: string) =>
    render(c, 'friend code', codePage({ error, code }), { status, user });

  const renderNotFound = (c: Context) => render(c, 'not found', errorPage('page not found', html`check the address, or go back to the home page`), { status: 404 });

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
    }), { user: viewer, page: 'history', width: 'wide' });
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
    const name = owner.slackName ?? (isOwn ? owner.nickname ?? 'your profile' : 'someone');
    // Public links are for people they gave it to, not search engines.
    c.header('X-Robots-Tag', 'noindex');
    return render(c, name, profilePage({
      name, avatarUrl: owner.slackAvatarUrl, bio: owner.bio, profile, today: zone.dateOf(now()),
      playing: owner.showPlaying ? { game: gameId ? store.getGame(gameId) : null } : null,
      historyUrl: !viewer || !owner.showHistory ? null : isOwn ? '/history' : `/history/${encodeURIComponent(owner.userId)}`,
      settings: isOwn ? { ...settingsOf(typed ?? owner), isShared: hasProfile(owner), tooLong: typed !== undefined, saved: saved ?? false } : null,
    }), { user: viewer, width: 'home', status: typed ? 422 : 200 });
  }

  async function currentLink(c: Context): Promise<Link | null> {
    const value = await getSignedCookie(c, config.sessionSecret, 'session', 'host');
    if (!value) return null;
    const [teamId, userId, expires] = value.split('.');
    if (!teamId || !userId || !(Number(expires) > now())) return null;
    return store.getLink({ teamId, userId });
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
      return render(c, 'blocked', errorPage("that didn't work", html`the request didn't come from this site. go back and try again`), { status: 403 });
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
      return render(c, 'switch status for slack', signedOutPage(Object.hasOwn(notices, notice) ? notices[notice] : undefined), { width: 'wide' });
    }
    if (link.state === 'new') return render(c, 'friend code', codePage(), { user: link });
    if (link.state === 'waiting') {
      return render(c, 'add the bot', waitingPage(await getBotCode()), { user: link, refresh: true });
    }
    const status = shownStatus(link, now());
    const game = status && link.lastGameId ? store.getGame(link.lastGameId) : null;
    const current = game ?? (status ? { id: '', name: titleOf(status), hasIcon: false } : null);
    const games = collection(store.getHistory(keyOf(link), 'others'), current, now());
    const art = link.lastGameIconUrl ? artId(link.lastGameIconUrl) : null;
    return render(c, 'home', homePage(link, games, now(), art && store.hasArt(art) ? `/art/${art}` : null), { user: link, width: 'home' });
  });

  async function goToSlack(c: Context, prefix = '') {
    const state = prefix + randomBytes(24).toString('base64url');
    await setSignedCookie(c, 'state', state, config.sessionSecret, { ...cookieOptions, maxAge: STATE_SECONDS });
    return c.redirect(slack.authorizeUrl(state));
  }

  app.get('/slack/start', (c) => goToSlack(c));

  // Not a form, as the security policy can block those from redirecting to Slack.
  app.get('/slack/change', async (c) => await currentLink(c) ? goToSlack(c, MOVE) : c.redirect('/'));

  app.get('/slack/callback', async (c) => {
    const expected = await getSignedCookie(c, config.sessionSecret, 'state', 'host');
    const isMove = expected ? expected.startsWith(MOVE) : false;
    if (c.req.query('error')) return c.redirect(isMove ? '/switch?notice=declined' : '/?notice=declined');

    const renderExpired = () =>
      render(c, 'sign in expired', errorPage('that sign in expired', html`sign in again from the home page`), { status: 400 });
    const code = c.req.query('code');
    deleteCookie(c, 'state', cookieOptions);
    if (!expected || !code || c.req.query('state') !== expected) return renderExpired();
    const from = isMove ? await currentLink(c) : null;
    if (isMove && !from) return renderExpired();

    let user: Awaited<ReturnType<SlackApi['exchangeCode']>>;
    try {
      user = await slack.exchangeCode(code);
    } catch {
      return render(c, 'slack broke', errorPage("couldn't sign you in", html`slack didn't finish signing you in. try again`), { status: 502 });
    }

    const key = { teamId: user.teamId, userId: user.userId };
    if (key.teamId !== config.slackTeamId) {
      await slack.revoke(user.token).catch(() => {});
      return render(c, 'wrong slack', errorPage('wrong slack', html`this only works with the Hack Club Slack. pick that one when you sign in`), { status: 403 });
    }

    let next = '/';
    if (from) {
      const result = await links.move(keyOf(from), key, user.token);
      if (result === 'gone') return renderExpired();
      next = `/switch?notice=${result}`;
      if (result === 'same' || result === 'taken') return c.redirect(next);
    } else store.saveSignIn(key, user.token);
    emojiList.retry(key);
    try {
      const { name, avatarUrl } = await slack.getStatus(user.token);
      if (name) store.updateLink(key, { slackName: name, slackAvatarUrl: avatarUrl ?? null });
    } catch {
      // Only for the corner of the page, so sign them in anyway.
    }
    const session = `${key.teamId}.${key.userId}.${now() + SESSION_SECONDS * 1000}`;
    await setSignedCookie(c, 'session', session, config.sessionSecret, { ...cookieOptions, maxAge: SESSION_SECONDS });
    return c.redirect(next);
  });

  app.post('/link/lookup', async (c) => {
    const link = await currentLink(c);
    if (link?.state !== 'new') return c.redirect('/', 303);

    const input = (await c.req.parseBody())['code'];
    const code = typeof input === 'string' ? input.trim().slice(0, 40) : '';
    if (!allowLookup(link)) return renderCode(c, link, 429, messages.limited, code);

    try {
      const result = await links.lookup(keyOf(link), code);
      if (!result.ok) return renderCode(c, link, 422, messages[result.reason], code);
      return render(c, 'is this you?', confirmPage(result.user.nickname), { user: link });
    } catch {
      return renderCode(c, link, 503, messages.nintendoDown, code);
    }
  });

  app.post('/link/confirm', async (c) => {
    const link = await currentLink(c);
    if (link?.state !== 'new') return c.redirect('/', 303);
    try {
      const result = await links.confirm(keyOf(link));
      return result === 'ok' ? c.redirect('/', 303) : renderCode(c, link, 422, messages[result]);
    } catch {
      return renderCode(c, link, 503, messages.nintendoDown);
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

  // Now part of the people page.
  app.get('/playing', (c) => c.redirect('/people'));

  app.get('/switch', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/');
    const notice = c.req.query('notice') ?? '';
    return render(c, 'my switch', switchPage(link, Object.hasOwn(switchNotices, notice) ? switchNotices[notice as keyof typeof switchNotices] : undefined), { user: link });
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
    return render(c, 'people', peoplePage(people, link.userId), { user: link, page: 'people', width: 'wide' });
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
    if (shares && !link.slackName) {
      try {
        const { name, avatarUrl } = await slack.getStatus(link.slackToken);
        who = { slackName: name ?? null, slackAvatarUrl: avatarUrl ?? null };
      } catch {
        return render(c, 'slack broke', errorPage("couldn't get your name from slack", html`nothing was saved. try again in a minute`), { status: 502, user: link });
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
    const rejected = fallbackOf(link) === EMOJI ? emojiErrors.rejected : emojiErrors.rejectedForDefault;
    const found = store.listGames().filter((game) => searchable(game.name).includes(searchable(q)));
    const hidden = store.getHidden(keyOf(link));
    // Theirs first. Otherwise the order stays.
    const isTheirs = ({ id }: { id: string }) => Number(emojis.has(id) || hidden.has(id));
    found.sort((a, b) => isTheirs(b) - isTheirs(a));
    const games = found.slice(0, show).map((game) => {
      const choice = emojis.get(game.id);
      return { ...game, hidden: hidden.has(game.id), emoji: choice?.emoji ?? '', error: choice?.rejected ? rejected : undefined };
    });
    const saved = c.req.query('saved') === '1';
    return render(c, 'games', gamesPage({
      games, q, show, hasMore: found.length > show, saved, fallback: fallbackOf(link),
      settings: q ? null : {
        emoji: link.defaultEmoji ?? '', wording: link.wording ?? '', emojiError: link.defaultEmojiRejected ? emojiErrors.rejected : undefined,
      },
    }), { user: link, page: 'games', width: 'wide' });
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

    // Left out of the form while searching.
    let settings: GameSettings | null = null;
    let defaultEmoji = link.defaultEmoji;
    let wording = link.wording;
    if (typeof body.default === 'string' && typeof body.wording === 'string') {
      const typed = body.default.trim();
      const emoji = typed ? normalizeEmoji(typed) : EMOJI;
      const words = cleanWording(body.wording);
      settings = {
        emoji: typed, emojiError: emoji ? undefined : emojiErrors.invalid,
        wording: body.wording, wordingError: words === undefined ? wordingError : undefined,
      };
      if (!emoji || words === undefined) valid = false;
      defaultEmoji = emoji === EMOJI ? null : emoji;
      wording = words ?? null;
    }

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
      // The controller only needs saving if it isn't their default.
      const after = !typed || (emoji === EMOJI && !defaultEmoji) ? '' : emoji;
      if (after !== before) changes.push([game.id, after || null]);
      return { ...game, hidden, emoji: typed };
    });
    const q = typeof body.q === 'string' ? body.q.slice(0, 100) : '';
    const show = showOf(body.show);
    if (!valid) return render(c, 'games', gamesPage({ games, q, show, hasMore: false, unsaved: true, fallback: fallbackOf(link), settings }), { status: 422, user: link, page: 'games', width: 'wide' });

    if (defaultEmoji !== link.defaultEmoji) store.updateLink(key, { defaultEmoji, defaultEmojiRejected: false });
    if (wording !== link.wording) store.updateLink(key, { wording });
    for (const [gameId, emoji] of changes) store.setEmoji(key, gameId, emoji);
    for (const [gameId, hidden] of hiddenChanges) store.setHidden(key, gameId, hidden);
    return c.redirect(gamesUrl(q, show, true), 303);
  });

  // For the picker: `q` searches, `names` looks up exact ones.
  app.get('/emojis', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.json({ error: 'sign in first' }, 401);
    const q = c.req.query('q');
    return c.json(q === undefined
      ? await emojiList.find(link, (c.req.query('names') ?? '').split(','))
      : await emojiList.search(link, q.trim().toLowerCase().slice(0, 100)));
  });

  app.get('/games/:id/icon', (c) => {
    const icon = store.getIcon(c.req.param('id'));
    if (!icon) return c.notFound();
    return c.body(new Uint8Array(icon.body), 200, { 'Content-Type': icon.type, 'Cache-Control': 'public, max-age=86400' });
  });

  app.get('/art/:id', (c) => {
    const art = store.getArt(c.req.param('id'));
    if (!art) return c.notFound();
    return c.body(new Uint8Array(art.body), 200, { 'Content-Type': art.type, 'Cache-Control': 'public, max-age=86400' });
  });

  app.get('/api', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/');
    const info = store.getApiKey(keyOf(link));
    return render(c, 'api', apiPage({ baseUrl: config.baseUrl, info, ...zoneOf(c), deleted: !info && c.req.query('deleted') === '1' }), { user: link });
  });

  app.post('/api/key', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/', 303);
    const newKey = createApiKey();
    store.setApiKey(keyOf(link), hashApiKey(newKey), now());
    // Shown here rather than after a redirect, as it isn't stored.
    return render(c, 'api', apiPage({ baseUrl: config.baseUrl, info: null, ...zoneOf(c), newKey }), { user: link });
  });

  app.post('/api/key/delete', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/', 303);
    store.deleteApiKey(keyOf(link));
    return c.redirect('/api?deleted=1', 303);
  });

  // Keys only, so the session cookie doesn't work here.
  for (const [path, toJson] of [['/api/me', accountJson], ['/api/me/history', historyJson]] as const) {
    app.get(path, (c) => {
      const apiKey = /^Bearer +(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
      const link = apiKey ? store.getLinkByApiKey(hashApiKey(apiKey)) : null;
      if (!link) {
        c.header('WWW-Authenticate', 'Bearer');
        return c.json({ error: 'missing or wrong api key' }, 401);
      }
      if (!allowApiCall(link)) {
        c.header('Retry-After', '60');
        return c.json({ error: 'too many requests. try again in a minute' }, 429);
      }
      store.markApiKeyUsed(keyOf(link), now());
      return c.json(toJson(link, store, { now: now(), baseUrl: config.baseUrl }));
    });
  }

  app.post('/disconnect', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/', 303);
    const cleared = await links.disconnect(keyOf(link));
    deleteCookie(c, 'session', cookieOptions);
    return c.redirect(cleared ? '/?notice=disconnected' : '/?notice=stuck', 303);
  });

  // Everyone else gets the usual "not found".
  app.get('/admin', async (c) => {
    const link = await currentLink(c);
    if (!link || !isAdmin(link)) return renderNotFound(c);
    const people = store.listLinks().filter(({ teamId }) => teamId === config.slackTeamId)
      .sort((a, b) => adminNameOf(a).localeCompare(adminNameOf(b)));
    const notice = c.req.query('notice') ?? '';
    return render(c, 'admin', adminPage({
      health: worker.health(), lastBackupAt: lastBackupAt(), startedAt, people, now: now(),
      q: (c.req.query('q') ?? '').trim().slice(0, 100), notice: Object.hasOwn(adminNotices, notice) ? adminNotices[notice] : undefined,
    }), { user: link, page: 'admin', width: 'wide' });
  });

  app.post('/admin/disconnect', async (c) => {
    const link = await currentLink(c);
    if (!link || !isAdmin(link)) return renderNotFound(c);
    const { user } = await c.req.parseBody();
    const person = typeof user === 'string' ? store.getLink({ teamId: config.slackTeamId, userId: user }) : null;
    if (!person) return c.redirect('/admin?notice=gone', 303);
    const cleared = await links.disconnect(keyOf(person));
    if (person.userId !== link.userId) return c.redirect(`/admin?notice=${cleared ? 'disconnected' : 'stuck'}`, 303);
    deleteCookie(c, 'session', cookieOptions);
    return c.redirect(`/?notice=${cleared ? 'disconnected' : 'stuck'}`, 303);
  });

  app.post('/sign-out', (c) => {
    deleteCookie(c, 'session', cookieOptions);
    return c.redirect('/', 303);
  });

  app.notFound((c) => isApi(c) ? c.json({ error: 'not found' }, 404) : renderNotFound(c));

  app.onError((err, c) => {
    // Name only: messages can include tokens.
    console.error('Request failed:', c.req.method, c.req.path, err.name);
    if (isApi(c)) return c.json({ error: 'something went wrong' }, 500);
    return render(c, 'error', errorPage('something went wrong', html`try again in a minute`), { status: 500 });
  });

  return app;
}

/** Shown for games without their own emoji. */
const fallbackOf = (link: Link) => (!link.defaultEmojiRejected && link.defaultEmoji) || EMOJI;

/** Counts per person, over a sliding window. */
function createLimit(max: number, window: number, now: () => number) {
  const calls = new Map<string, number[]>();
  return ({ teamId, userId }: UserKey): boolean => {
    const id = `${teamId}.${userId}`;
    const recent = (calls.get(id) ?? []).filter((at) => at > now() - window);
    const allowed = recent.length < max;
    if (allowed) recent.push(now());
    calls.set(id, recent);
    return allowed;
  };
}

const keyOf = ({ teamId, userId }: UserKey): UserKey => ({ teamId, userId });
const settingsOf = ({ bio, showPlaying, showHistory, isPublic }: Settings): Settings => ({ bio, showPlaying, showHistory, isPublic });
const isApi = (c: Context) => c.req.path.startsWith('/api/') && !c.req.path.startsWith('/api/key');
const showOf = (value: unknown) => Math.max(PAGE_SIZE, Math.floor(Number(value)) || 0);
/** So "pokemon" finds "Pokémon". */
const searchable = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
