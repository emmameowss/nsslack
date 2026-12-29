import { html } from 'hono/html';
import { assetUrl, icon } from './assets.js';
import { EMOJI, PREFIX } from './status.js';
import type { Game, Link, Playing } from './types.js';

export type Html = ReturnType<typeof html>;

const themeUrl = assetUrl('theme.js');
const codeUrl = assetUrl('code.js');
const liveUrl = assetUrl('live.js');
const gamesJsUrl = assetUrl('games.js');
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
        ? html`<div class="d-flex flex-wrap align-items-center column-gap-3 row-gap-2">
            <a class="link-body-emphasis text-decoration-none small" href="/">home</a>
            <a class="link-body-emphasis text-decoration-none small" href="/playing">playing</a>
            <a class="link-body-emphasis text-decoration-none small" href="/history">history</a>
            <a class="link-body-emphasis text-decoration-none small" href="/games">games</a>
            <form method="post" action="/sign-out">
              <button class="btn btn-sm btn-outline-secondary">sign out</button>
            </form>
          </div>`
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

export const card = (content: Html) =>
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
  stuck: html`disconnected, and your data's deleted. slack didn't answer though, so if your game status is still there, clear it yourself`,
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

export function accountPage(link: Link, game: Game | null, now: number): Html {
  const paused = link.state === 'paused';
  const status = !paused && link.lastRequested && (link.lastExpiresAt ?? 0) > now ? link.lastRequested : null;
  const name = link.lastRequestedEmoji ?? EMOJI;
  const emoji = name === EMOJI
    ? '🎮'
    : link.lastEmojiUrl ? html`<img class="emoji" src="${link.lastEmojiUrl}" alt="${name}" title="${name}">` : name;
  const title = game?.name ?? status?.slice(PREFIX.length) ?? '';

  return html`
    ${card(html`
      <div id="live" data-page="account" data-every="10">
        <div class="d-flex justify-content-between align-items-center mb-4">
          <span class="small text-body-secondary"><span class="dot ${paused ? '' : 'dot-on'}"></span>${paused ? 'paused' : 'connected'}</span>
          <form method="post" action="${paused ? '/resume' : '/pause'}">
            <button class="btn btn-sm ${paused ? 'btn-primary' : 'btn-outline-secondary'}">
              ${paused ? icon('play-fill') : icon('pause-fill')} ${paused ? 'resume' : 'pause'}
            </button>
          </form>
        </div>
        <div class="now">
          ${gameIcon(status && game ? game : { id: '', hasIcon: false }, paused ? 'pause-fill' : 'controller')}
          <div>
            ${paused
              ? html`<h1 class="h4">taking a break</h1><p class="mb-0 text-body-secondary">your status won't change until you resume</p>`
              : status
                ? html`<h1 class="h3 text-break">${title}</h1>
                  <p class="mb-0 small text-body-secondary">on slack</p>
                  <p class="mb-0 text-break">${emoji} ${status}</p>`
                : html`<h1 class="h4">not playing anything</h1>
                  <p class="mb-0 text-body-secondary">start a game and it'll show up here in a minute. if it doesn't, make sure friends can see your online status in your switch settings</p>`}
          </div>
        </div>
        ${status ? html`<a class="btn btn-outline-primary w-100 mt-4" href="${gamesUrl(title, PAGE_SIZE)}">change emoji</a>` : ''}
      </div>
      <script src="${liveUrl}"></script>`)}
    <div class="mt-3">${card(html`
      <h2 class="h6 text-body-secondary">your switch</h2>
      <p class="mb-0 text-break">${link.nickname ?? 'no name'}
        ${link.codeLast4 ? html`<span class="text-body-secondary small">· friend code ending in ${link.codeLast4}</span>` : ''}</p>
      <details class="mt-3">
        <summary class="text-danger small">disconnect</summary>
        <p class="mt-2">takes your game off slack, unfriends the bot and deletes your data, including your history</p>
        <form method="post" action="/disconnect">
          <button class="btn btn-danger w-100">disconnect</button>
        </form>
      </details>`)}</div>`;
}

export const PAGE_SIZE = 30;

export interface GameRow {
  id: string;
  name: string;
  hasIcon: boolean;
  hidden: boolean;
  emoji: string;
  error?: Html;
}

export const emojiErrors = {
  invalid: html`use its slack name, like :mushroom:`,
  rejected: html`slack doesn't have that emoji, so you got the controller`,
};

export const gameIcon = ({ id, hasIcon }: Pick<Game, 'id' | 'hasIcon'>, fallback = 'controller') => hasIcon
  ? html`<img class="game-icon rounded" src="/games/${id}/icon" alt="" loading="lazy">`
  : html`<span class="game-icon rounded bg-body-tertiary border text-body-secondary">${icon(fallback)}</span>`;

export function playingPage(people: Playing[], { showPlaying }: Link): Html {
  const person = ({ name, avatarUrl, game }: Playing) => html`
    <li class="d-flex align-items-center gap-3 border-top py-3">
      ${gameIcon(game)}
      <div class="text-break">
        <div>
          ${avatarUrl ? html`<img class="avatar rounded" src="${avatarUrl}" alt="">` : ''}
          ${name}
        </div>
        <div class="small text-body-secondary">${game.name}</div>
      </div>
    </li>`;

  return card(html`
    <h1 class="h4">playing now</h1>
    <div id="live" data-page="playing" data-every="10">
      ${people.length
        ? html`<ul class="list-unstyled mb-0">${people.map(person)}</ul>`
        : html`<p class="text-body-secondary">nobody right now, or they're not showing it</p>`}
    </div>
    <form class="border-top pt-3" method="post" action="/playing">
      <p class="small text-body-secondary">${showPlaying
        ? "you're on this page when you play something. games you hide don't show up"
        : "you're not on this page. if you turn it on, anyone signed in here can see your name and what you're playing"}</p>
      <button class="btn ${showPlaying ? 'btn-outline-secondary' : 'btn-primary'} w-100" name="show" value="${showPlaying ? '0' : '1'}">
        ${showPlaying ? 'stop showing me' : 'show me here'}
      </button>
    </form>
    <script src="${liveUrl}"></script>`);
}

function gameRow({ id, name, hasIcon, hidden, emoji, error }: GameRow): Html {
  return html`
    <li class="game border-top py-3">
      ${gameIcon({ id, hasIcon })}
      <div>
        <label class="text-break" for="e-${id}">${name}</label>
        <div class="form-check small text-body-secondary mb-0">
          <input class="form-check-input" type="checkbox" id="h-${id}" name="h-${id}" ${hidden ? 'checked' : ''}>
          <label class="form-check-label" for="h-${id}">hide<span class="visually-hidden"> ${name}</span></label>
        </div>
      </div>
      <div class="game-emoji">
        <input class="form-control ${error ? 'is-invalid' : ''}" id="e-${id}" name="e-${id}" value="${emoji}"
          placeholder="${EMOJI}" maxlength="130" autocomplete="off" autocapitalize="none" spellcheck="false"
          ${error ? html`aria-invalid="true" aria-describedby="error-${id}"` : ''}>
        ${error ? html`<div class="invalid-feedback" id="error-${id}">${error}</div>` : ''}
      </div>
    </li>`;
}

interface GamesView {
  games: GameRow[];
  q: string;
  show: number;
  hasMore: boolean;
  saved?: boolean;
}

/** Link back to the same search, showing this many. */
export function gamesUrl(q: string, show: number, saved = false): string {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (show > PAGE_SIZE) params.set('show', String(show));
  if (saved) params.set('saved', '1');
  return params.size ? `/games?${params}` : '/games';
}

export function gamesPage({ games, q, show, hasMore, saved }: GamesView): Html {
  return html`
    ${saved ? alert('info', html`saved. if you're playing right now, give it a minute`) : ''}
    ${card(html`
      <h1 class="h4">game emojis</h1>
      <p>pick an emoji for each game and it'll show on slack instead of the controller. custom ones work too, just use the name. hidden games never show up in your status, and aren't saved in your history</p>
      ${games.length || q
        ? html`<form class="input-group mb-3" method="get" action="/games" role="search">
            <input class="form-control" type="search" name="q" value="${q}" placeholder="find a game" aria-label="find a game" maxlength="100">
            <button class="btn btn-outline-secondary">search</button>
          </form>`
        : ''}
      ${games.length
        ? html`<form id="games" method="post" action="/games">
            <input type="hidden" name="q" value="${q}">
            <input type="hidden" name="show" value="${show}">
            <ul class="list-unstyled mb-0">${games.map(gameRow)}</ul>
            ${hasMore ? html`<a class="btn btn-outline-secondary w-100" id="more" href="${gamesUrl(q, show + PAGE_SIZE)}">show more</a>` : ''}
            <button class="btn btn-primary w-100 mt-3">save</button>
          </form>
          <script src="${gamesJsUrl}"></script>`
        : q
          ? html`<p class="mb-0">nothing called "${q}". <a href="/games">see all games</a></p>`
          : html`<p class="mb-0 text-body-secondary">no games yet. play something and it'll show up here</p>`}
    `)}`;
}

export function errorPage(title: string, message: Html): Html {
  return card(html`
    <h1 class="h4">${title}</h1>
    <p>${message}</p>
    <a class="btn btn-primary" href="/">go back</a>`);
}
