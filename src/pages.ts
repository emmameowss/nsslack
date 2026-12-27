import { html } from 'hono/html';
import { assetUrl, icon } from './assets.js';
import type { Link } from './types.js';

export type Html = ReturnType<typeof html>;

const themeUrl = assetUrl('theme.js');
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
  ${o.refresh ? html`<meta http-equiv="refresh" content="15">` : ''}
  <title>${o.title} · nsslack</title>
  <script src="${themeUrl}"></script>
  <link rel="stylesheet" href="${bootstrapUrl}">
  <link rel="stylesheet" href="${appUrl}">
</head>
<body class="bg-body-tertiary">
  <nav class="navbar bg-body border-bottom">
    <div class="container">
      <a class="navbar-brand fw-semibold" href="/">${icon('controller')} nsslack</a>
      ${o.signedIn
        ? html`<form method="post" action="/sign-out">
            <button class="btn btn-sm btn-outline-secondary">Sign out</button>
          </form>`
        : ''}
    </div>
  </nav>
  <main class="container py-4 py-sm-5">${content}</main>
  <footer class="container py-4 text-center text-body-secondary small">
    Not affiliated with Nintendo or Slack · <a class="link-secondary" href="${o.sourceUrl}">Source code</a>
  </footer>
</body>
</html>`;
}

const card = (content: Html) =>
  html`<div class="card shadow-sm"><div class="card-body p-4">${content}</div></div>`;

const alert = (kind: 'danger' | 'warning' | 'info', message: Html) =>
  html`<div class="alert alert-${kind}" role="alert">${message}</div>`;

const step = (n: 2 | 3) => html`<p class="text-body-secondary small mb-1">Step ${n} of 3</p>`;

export const messages = {
  invalid: html`A friend code has 12 digits, like SW-1234-5678-9012.`,
  not_found: html`We couldn't find that friend code. Check it and try again.`,
  claimed: html`That Switch account is already linked to someone else. If it's yours, ask whoever runs this app to release it.`,
  expired: html`That took a little too long. Enter your code again.`,
  limited: html`That's a lot of tries. Wait an hour and try again.`,
  nintendoDown: html`Nintendo isn't responding. Try again in a few minutes.`,
};

export const notices: Record<string, Html> = {
  declined: html`Sign-in was cancelled, so nothing was connected.`,
  disconnected: html`You're disconnected and your data has been deleted.`,
};

export function signedOutPage(notice?: Html): Html {
  return html`
    ${notice ? alert('info', notice) : ''}
    <h1 class="h2 fw-bold">Show your Switch game on Slack</h1>
    <p class="lead">Your Slack status will show the Switch game you're playing. Everyone in your workspace can see it.</p>
    <a class="btn btn-primary btn-lg w-100 mb-4" href="/slack/start">${icon('slack')} Sign in with Slack</a>
    ${card(html`
      <h2 class="h6">How it works</h2>
      <ol class="mb-3 ps-3">
        <li>Sign in with Slack.</li>
        <li>Enter your Switch friend code.</li>
        <li>Send our bot a friend request from your Switch.</li>
      </ol>
      <p class="mb-0 text-body-secondary small">You never enter your Nintendo password. If you set your own Slack status, it stays put.</p>
    `)}`;
}

export function codePage(o: { error?: Html; code?: string } = {}): Html {
  return card(html`
    ${step(2)}
    <h1 class="h4">What's your friend code?</h1>
    <p>On your Switch, select your profile picture. It's on your profile and starts with SW.</p>
    <form method="post" action="/link/lookup">
      <label class="form-label" for="code">Friend code</label>
      <input class="form-control form-control-lg ${o.error ? 'is-invalid' : ''}" id="code" name="code"
        value="${o.code ?? ''}" placeholder="SW-0000-0000-0000" maxlength="40" autocomplete="off" required autofocus
        ${o.error ? html`aria-invalid="true" aria-describedby="code-error"` : ''}>
      ${o.error ? html`<div class="invalid-feedback" id="code-error">${o.error}</div>` : ''}
      <button class="btn btn-primary w-100 mt-3">Continue</button>
    </form>`);
}

export function confirmPage(nickname: string): Html {
  return card(html`
    ${step(2)}
    <h1 class="h4">Is this you?</h1>
    <p class="fs-3 fw-semibold text-break my-3">${nickname}</p>
    <form method="post" action="/link/confirm">
      <button class="btn btn-primary w-100">Yes, that's me</button>
    </form>
    <a class="btn btn-link w-100 mt-2" href="/">No, change the code</a>`);
}

export function waitingPage(botCode: string | null): Html {
  return card(html`
    ${step(3)}
    <h1 class="h4">Send our bot a friend request</h1>
    ${botCode
      ? html`<p class="code font-monospace fw-semibold text-center border rounded bg-body-tertiary py-3 my-3">SW-${botCode}</p>`
      : alert('warning', html`Nintendo isn't responding. The bot's friend code will show up here when it's back.`)}
    <ol class="ps-3">
      <li>On your Switch, select your profile picture.</li>
      <li>Choose <strong>Add Friend</strong>, then <strong>Search with Friend Code</strong>.</li>
      <li>Enter the code above and send the request.</li>
    </ol>
    <p class="d-flex align-items-center gap-2" role="status">
      <span class="spinner-border spinner-border-sm text-primary" aria-hidden="true"></span>
      Waiting for your request. This page updates by itself.
    </p>
    <p class="text-body-secondary small">Already sent a request? Cancel it on your Switch and send a new one.</p>
    <form method="post" action="/link/cancel">
      <button class="btn btn-outline-secondary w-100">Use a different code</button>
    </form>`);
}

export function accountPage(link: Link, now: number): Html {
  const paused = link.state === 'paused';
  const game = !paused && link.lastRequested && (link.lastExpiresAt ?? 0) > now ? link.lastRequested : null;

  return card(html`
    <div class="d-flex justify-content-between align-items-start gap-3">
      <div>
        <h1 class="h4 mb-0 text-break">${link.nickname ?? 'Your Switch'}</h1>
        ${link.codeLast4 ? html`<p class="text-body-secondary small mb-0">Friend code ending ${link.codeLast4}</p>` : ''}
      </div>
      <span class="badge ${paused ? 'text-bg-secondary' : 'text-bg-success'}">${paused ? 'Paused' : 'Connected'}</span>
    </div>
    <div class="border rounded bg-body-tertiary p-3 my-4">
      <h2 class="h6 text-body-secondary">Slack status</h2>
      ${paused
        ? html`<p class="mb-0">Your games aren't being shared.</p>`
        : game
          ? html`<p class="fs-5 mb-0 text-break">🎮 ${game}</p>`
          : html`<p class="mb-2">Nothing playing right now. If that's wrong, check that your Switch shares your online status with friends.</p>
              <p class="mb-0 small text-body-secondary">If you've set your own Slack status, we leave it alone.</p>`}
    </div>
    <form method="post" action="${paused ? '/resume' : '/pause'}">
      <button class="btn ${paused ? 'btn-primary' : 'btn-outline-primary'} w-100">
        ${paused ? icon('play-fill') : icon('pause-fill')} ${paused ? 'Resume' : 'Pause'}
      </button>
    </form>
    <details class="mt-4">
      <summary class="text-danger">Disconnect</summary>
      <p class="mt-2">This clears your game status, removes the bot from your friends list and deletes your data.</p>
      <form method="post" action="/disconnect">
        <button class="btn btn-danger w-100">Disconnect</button>
      </form>
    </details>`);
}

export function errorPage(title: string, message: Html): Html {
  return card(html`
    <h1 class="h4">${title}</h1>
    <p>${message}</p>
    <a class="btn btn-primary" href="/">Go back</a>`);
}
