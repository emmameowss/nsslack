import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { html } from 'hono/html';
import { secureHeaders } from 'hono/secure-headers';
import { assets } from './assets.js';
import {
  accountPage, codePage, confirmPage, errorPage, layout, messages, notices, signedOutPage, waitingPage, type Html,
} from './pages.js';
import type { Config, Link, Links, NintendoApi, SlackApi, Store, UserKey, Worker } from './types.js';

const MINUTE = 60_000;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const STATE_SECONDS = 10 * 60;
const MAX_LOOKUPS = 10;
const LOOKUP_WINDOW = 60 * MINUTE;
const UNHEALTHY_AFTER = 20 * MINUTE;

const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'Lax', prefix: 'host' } as const;

export interface WebDeps {
  config: Config;
  store: Store;
  slack: SlackApi;
  nintendo: NintendoApi;
  links: Links;
  worker: Worker;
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
    render(c, 'Friend code', codePage({ error, code }), { status, signedIn: true });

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

  const getBotCode = async () => {
    try {
      return (botCode ??= await nintendo.botFriendCode());
    } catch {
      return null;
    }
  };

  app.use(secureHeaders({
    // 'no-referrer' would send "Origin: null" on our own forms.
    referrerPolicy: 'same-origin',
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      styleSrc: ["'self'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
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
      return render(c, 'Blocked', errorPage('That request was blocked', html`Go back and try again from this site.`), { status: 403 });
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
      return render(c, 'Switch status for Slack', signedOutPage(Object.hasOwn(notices, notice) ? notices[notice] : undefined));
    }
    if (link.state === 'new') return render(c, 'Friend code', codePage(), { signedIn: true });
    if (link.state === 'waiting') {
      return render(c, 'Friend request', waitingPage(await getBotCode()), { signedIn: true, refresh: true });
    }
    return render(c, 'Your account', accountPage(link, now()), { signedIn: true });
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
      return render(c, 'Sign-in expired', errorPage('That sign-in expired', html`Go back and sign in with Slack again.`), { status: 400 });
    }

    let user: Awaited<ReturnType<SlackApi['exchangeCode']>>;
    try {
      user = await slack.exchangeCode(code);
    } catch {
      return render(c, 'Slack problem', errorPage("Slack didn't finish signing you in", html`Try again in a minute.`), { status: 502 });
    }

    const key = { teamId: user.teamId, userId: user.userId };
    if (key.teamId !== config.slackTeamId) {
      await slack.revoke(user.token).catch(() => {});
      return render(c, 'Wrong workspace', errorPage('Wrong Slack workspace', html`This app only works in one workspace. Switch to it in Slack, then sign in again.`), { status: 403 });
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
      return render(c, 'Is this you?', confirmPage(result.user.nickname), { signedIn: true });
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

  app.post('/disconnect', async (c) => {
    const link = await currentLink(c);
    if (!link) return c.redirect('/', 303);
    await links.disconnect(keyOf(link));
    deleteCookie(c, 'session', cookieOptions);
    return c.redirect('/?notice=disconnected', 303);
  });

  app.post('/sign-out', (c) => {
    deleteCookie(c, 'session', cookieOptions);
    return c.redirect('/', 303);
  });

  app.notFound((c) => render(c, 'Not found', errorPage('Page not found', html`There's nothing at this address.`), { status: 404 }));

  app.onError((err, c) => {
    // Name only: messages can include tokens.
    console.error('Request failed:', c.req.method, c.req.path, err.name);
    return render(c, 'Error', errorPage('Something went wrong', html`Try again in a minute.`), { status: 500 });
  });

  return app;
}

const keyOf = ({ teamId, userId }: UserKey): UserKey => ({ teamId, userId });
