import { html } from 'hono/html';
import { assetUrl, icon } from './assets.js';
import type { Link } from './types.js';

export type Html = ReturnType<typeof html>;

const themeUrl = assetUrl('theme.js');
const codeUrl = assetUrl('code.js');
const liveUrl = assetUrl('live.js');
const bootstrapUrl = assetUrl('bootstrap.css');
const appUrl = assetUrl('app.css');

interface LayoutOptions {
  title: string;
  sourceUrl: string;
  signedIn?: boolean;
  refresh?: boolean;
}

export function layout(o: LayoutOptions, content: Html): Html {
  return html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${o.refresh ? html`<noscript><meta http-equiv="refresh" content="15"></noscript>` : ''}
  <title>${o.title} · nsslack</title>
  <script src="${themeUrl}"></script>
  <link rel="stylesheet" href="${bootstrapUrl}">
  <link rel="stylesheet" href="${appUrl}">
</head>
<body class="bg-body-tertiary">
  <nav class="navbar bg-body border-bottom">
    <div class="container">
      <a class="navbar-brand fw-medium" href="/">nsslack</a>
      ${o.signedIn
        ? html`<form method="post" action="/sign-out">
            <button class="btn btn-sm btn-outline-secondary">sign out</button>
          </form>`
        : ''}
    </div>
  </nav>
  <main class="container py-4 py-sm-5">${content}</main>
  <footer class="container py-4 text-center text-body-secondary small">
    not made by nintendo or slack · <a class="text-reset" href="${o.sourceUrl}">source code</a>
  </footer>
</body>
</html>`;
}

const card = (content: Html) =>
  html`<div class="card shadow-sm"><div class="card-body p-4">${content}</div></div>`;

const alert = (kind: 'danger' | 'warning' | 'info', message: Html) =>
  html`<div class="alert alert-${kind}" role="alert">${message}</div>`;

const step = (n: 2 | 3) => html`<p class="text-body-secondary small mb-1">step ${n} of 3</p>`;

export const messages = {
  invalid: html`that's not a friend code, it should look like SW-1234-5678-9012`,
  not_found: html`nobody has that friend code, check for typos`,
  claimed: html`someone already linked that switch. if it's yours, message whoever runs this and they'll sort it out`,
  expired: html`you took too long, put your code in again`,
  limited: html`too many tries, come back in an hour`,
  nintendoDown: html`nintendo's down or something, try again in a few minutes`,
};

export const notices: Record<string, Html> = {
  declined: html`you cancelled the slack sign in`,
  disconnected: html`disconnected, and your data's deleted. old backups are gone within a week`,
};

export function signedOutPage(notice?: Html): Html {
  return html`
    ${notice ? alert('info', notice) : ''}
    <h1 class="h2 fw-medium">your switch game, on slack</h1>
    <p class="lead">sets your slack status to whatever you're playing on your switch</p>
    <a class="btn btn-primary btn-lg w-100 mb-4" href="/slack/start">${icon('slack')} sign in with slack</a>
    ${card(html`
      <h2 class="h6">how to set it up</h2>
      <ol class="mb-3 ps-3">
        <li>sign in with slack</li>
        <li>put in your switch friend code</li>
        <li>add the bot as a friend on your switch</li>
      </ol>
      <p class="mb-0 text-body-secondary small">no nintendo password needed. if you already have a status, you'll get it back when you stop playing</p>
    `)}`;
}

export function codePage(o: { error?: Html; code?: string } = {}): Html {
  return card(html`
    ${step(2)}
    <h1 class="h4">what's your friend code?</h1>
    <p>click your profile picture on your switch, it's the thing that starts with SW</p>
    <form method="post" action="/link/lookup">
      <label class="form-label" for="code">friend code</label>
      <input class="form-control form-control-lg ${o.error ? 'is-invalid' : ''}" id="code" name="code"
        value="${o.code ?? ''}" placeholder="SW-0000-0000-0000" maxlength="40" inputmode="numeric" autocomplete="off" required autofocus
        ${o.error ? html`aria-invalid="true" aria-describedby="code-error"` : ''}>
      ${o.error ? html`<div class="invalid-feedback" id="code-error">${o.error}</div>` : ''}
      <button class="btn btn-primary w-100 mt-3">next</button>
    </form>
    <script src="${codeUrl}"></script>`);
}

export function confirmPage(nickname: string): Html {
  return card(html`
    ${step(2)}
    <h1 class="h4">is this you?</h1>
    <p class="fs-3 fw-medium text-break my-3">${nickname}</p>
    <form method="post" action="/link/confirm">
      <button class="btn btn-primary w-100">yep</button>
    </form>
    <a class="btn btn-link w-100 mt-2" href="/">nope, wrong code</a>`);
}

export function waitingPage(botCode: string | null): Html {
  return card(html`
    <div id="live" data-page="waiting" data-every="3">
    ${step(3)}
    <h1 class="h4">add the bot as a friend</h1>
    ${botCode
      ? html`<p class="code font-monospace fw-medium text-center border rounded bg-body-tertiary py-3 my-3">SW-${botCode}</p>`
      : alert('warning', html`nintendo's down or something. the bot's friend code will show up here once it's back`)}
    <ol class="ps-3">
      <li>click your profile picture on your switch</li>
      <li>go to <strong>Add Friend</strong>, then <strong>Search with Friend Code</strong></li>
      <li>type in that code and send the request</li>
    </ol>
    <p class="d-flex align-items-center gap-2" role="status">
      <span class="spinner-border spinner-border-sm text-primary" aria-hidden="true"></span>
      waiting for your request, no need to refresh
    </p>
    <p class="text-body-secondary small">sent one before getting to this page? cancel it and send it again, old ones don't count</p>
    <form method="post" action="/link/cancel">
      <button class="btn btn-outline-secondary w-100">use a different code</button>
    </form>
    </div>
    <script src="${liveUrl}"></script>`);
}

export function accountPage(link: Link, now: number): Html {
  const paused = link.state === 'paused';
  const game = !paused && link.lastRequested && (link.lastExpiresAt ?? 0) > now ? link.lastRequested : null;

  return card(html`
    <div id="live" data-page="account" data-every="10">
    <div class="d-flex justify-content-between align-items-start gap-3">
      <div>
        <h1 class="h4 mb-0 text-break">${link.nickname ?? 'your switch'}</h1>
        ${link.codeLast4 ? html`<p class="text-body-secondary small mb-0">friend code ending in ${link.codeLast4}</p>` : ''}
      </div>
      <span class="badge ${paused ? 'badge-off' : 'badge-on'}">${paused ? 'paused' : 'connected'}</span>
    </div>
    <div class="border rounded bg-body-tertiary p-3 my-4">
      <h2 class="h6 text-body-secondary">slack status</h2>
      ${paused
        ? html`<p class="mb-0">paused, so your status won't change</p>`
        : game
          ? html`<p class="fs-5 mb-0 text-break">🎮 ${game}</p>`
          : html`<p class="mb-0">you're not playing anything. if you are, make sure friends can see your online status in your switch settings</p>`}
    </div>
    <form method="post" action="${paused ? '/resume' : '/pause'}">
      <button class="btn ${paused ? 'btn-primary' : 'btn-outline-primary'} w-100">
        ${paused ? icon('play-fill') : icon('pause-fill')} ${paused ? 'resume' : 'pause'}
      </button>
    </form>
    </div>
    <details class="mt-4">
      <summary class="text-danger">disconnect</summary>
      <p class="mt-2">takes your game off slack, unfriends the bot and deletes your data</p>
      <form method="post" action="/disconnect">
        <button class="btn btn-danger w-100">disconnect</button>
      </form>
    </details>
    <script src="${liveUrl}"></script>`);
}

export function errorPage(title: string, message: Html): Html {
  return card(html`
    <h1 class="h4">${title}</h1>
    <p>${message}</p>
    <a class="btn btn-primary" href="/">go back</a>`);
}
