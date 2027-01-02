import { html } from 'hono/html';
import { assetUrl, icon } from './assets.js';
import type { Tile } from './profile.js';
import { EMOJI, MAX_WORDING, PREFIX, WORDING } from './status.js';
import type { Game, Link } from './types.js';

export type Html = ReturnType<typeof html>;

const codeUrl = assetUrl('code.js');
export const liveUrl = assetUrl('live.js');
const gamesJsUrl = assetUrl('games.js');
const menuUrl = assetUrl('menu.js');
const appUrl = assetUrl('app.css');

const NAV = ['people', 'history', 'games'] as const;

export interface LayoutOptions {
  title: string;
  sourceUrl: string;
  /** Null if they're signed out. */
  user: Link | null;
  page?: (typeof NAV)[number] | 'admin';
  /** Adds the link to /admin. */
  isAdmin?: boolean;
  width?: 'form' | 'home' | 'wide';
  refresh?: boolean;
}

export const profileUrl = (userId: string) => `/people/${encodeURIComponent(userId)}`;

/** Their picture, or the first letter of their name. */
export const face = (name: string, url: string | null, size = '') => url
  ? html`<img class="face ${size}" src="${url}" alt="">`
  : html`<span class="face ${size}" aria-hidden="true">${[...new Intl.Segmenter().segment(name)][0]?.segment ?? ''}</span>`;

function userMenu({ userId, slackName, slackAvatarUrl, nickname }: Link): Html {
  const name = slackName ?? nickname ?? 'you';
  return html`<details class="menu">
      <summary aria-label="${name}, menu">${face(name, slackAvatarUrl)}<span>${name}</span>${icon('chevron-down')}</summary>
      <div class="pop">
        <a href="${profileUrl(userId)}">profile</a>
        <a href="/switch">my switch</a>
        <a href="/api">api</a>
        <form method="post" action="/sign-out"><button>sign out</button></form>
      </div>
    </details>`;
}

export function layout(o: LayoutOptions, content: Html): Html {
  return html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  ${o.refresh ? html`<noscript><meta http-equiv="refresh" content="15"></noscript>` : ''}
  <title>${o.title} | nsslack</title>
  <link rel="stylesheet" href="${appUrl}">
</head>
<body>
  <header class="top">
    <a class="brand" href="/">nsslack</a>
    ${o.user
      ? html`<nav aria-label="pages">${[...NAV, ...(o.isAdmin ? ['admin'] as const : [])].map((page) =>
          html`<a href="/${page}" ${page === o.page ? html`aria-current="page"` : ''}>${page}</a>`)}</nav>
        ${userMenu(o.user)}`
      : ''}
  </header>
  <main class="${o.width ?? 'form'}">${content}</main>
  <footer>not made by nintendo or slack. <a href="${o.sourceUrl}">source code</a></footer>
  ${o.user ? html`<script src="${menuUrl}"></script>` : ''}
</body>
</html>`;
}

export const note = (message: Html) => html`<p class="note" role="status">${message}</p>`;

const step = (n: 2 | 3) => html`<p class="step">step ${n} of 3</p>`;

export const messages = {
  invalid: html`that's not a friend code. it should look like SW-1234-5678-9012`,
  not_found: html`nobody has that friend code. check it for typos`,
  claimed: html`someone already linked that switch. if it's yours, message whoever runs this site`,
  expired: html`that took too long. put your code in again`,
  limited: html`too many tries. come back in an hour`,
  nintendoDown: html`can't reach nintendo. try again in a few minutes`,
};

export const notices: Record<string, Html> = {
  declined: html`you cancelled the slack sign in`,
  disconnected: html`you're disconnected and your data is deleted. backups are gone within a week`,
  stuck: html`you're disconnected and your data is deleted. slack didn't answer, so if your game status is still there, clear it yourself`,
};

export const switchNotices: Record<'moved' | 'stuck' | 'same' | 'taken' | 'declined', Html> = {
  moved: html`your slack account is changed`,
  stuck: html`your slack account is changed. slack didn't answer, so if your game status is still on the old account, clear it yourself`,
  same: html`that's the account you already use. switch accounts in slack, then try again`,
  taken: html`that slack account already uses nsslack. disconnect it first, then try again`,
  declined: html`you cancelled the slack sign in`,
};

/** Games as one picture. The first is the biggest. */
export const tiles = (games: Game[]) => games.length
  ? html`<div class="tiles n${games.length}" data-first="${games[0]!.id}">${games.map(({ id, name, hasIcon }) => hasIcon
      ? html`<img src="/games/${id}/icon" alt="${name}">`
      : html`<span>${name}</span>`)}</div>`
  : '';

/** Small art for lists. */
export const art = ({ id, hasIcon }: Pick<Game, 'id' | 'hasIcon'>) => hasIcon
  ? html`<img class="art" src="/games/${id}/icon" alt="" loading="lazy">`
  : html`<span class="art">${icon('controller')}</span>`;

export function signedOutPage(notice?: Html): Html {
  return html`
    ${notice ? note(notice) : ''}
    <div class="hero">
      <div class="stack">
        <h1>show your switch game as your slack status</h1>
        <p>it changes when you start a game, and puts your old status back when you stop.</p>
        <p><a class="btn" href="/slack/start">sign in with slack</a></p>
        <p class="quiet">only for the Hack Club Slack. you don't need your nintendo password.</p>
      </div>
      <div class="tiles n5" aria-hidden="true"><i class="c1"></i><i class="c2"></i><i class="c3"></i><i class="c4"></i><i class="c5"></i></div>
    </div>
    <div class="part">
      <h2>how to set it up</h2>
      <ol class="steps">
        <li>sign in with slack</li>
        <li>put in your switch friend code</li>
        <li>add the bot as a friend on your switch</li>
      </ol>
    </div>`;
}

export function codePage(o: { error?: Html; code?: string } = {}): Html {
  return html`
    ${step(2)}
    <form class="stack" method="post" action="/link/lookup">
      <h1><label for="code">what's your friend code?</label></h1>
      <p id="code-help">on your switch, open your profile. the code starts with SW.</p>
      <div>
        <input class="input code" id="code" name="code"
          value="${o.code ?? ''}" placeholder="SW-0000-0000-0000" maxlength="40" inputmode="numeric" autocomplete="off" required autofocus
          aria-describedby="code-help${o.error ? ' code-error' : ''}" ${o.error ? html`aria-invalid="true"` : ''}>
        ${o.error ? html`<p class="error" id="code-error">${o.error}</p>` : ''}
      </div>
      <button class="btn">next</button>
    </form>
    <script src="${codeUrl}"></script>`;
}

export function confirmPage(nickname: string): Html {
  return html`
    ${step(2)}
    <div class="stack">
      <h1>is this you?</h1>
      <p class="botcode">${nickname}</p>
      <form class="find" method="post" action="/link/confirm">
        <button class="btn">yes, that's me</button>
        <a class="btn second" href="/">no, go back</a>
      </form>
    </div>`;
}

export function waitingPage(botCode: string | null): Html {
  return html`
    <div id="live" data-page="waiting" data-every="3">
      ${step(3)}
      <div class="stack">
        <h1>add the bot as a friend</h1>
        ${botCode
          ? html`<p class="botcode">SW-${botCode}</p>`
          : html`<p class="error">can't reach nintendo. the bot's friend code shows up here once it's back</p>`}
        <ol>
          <li>open your profile on your switch</li>
          <li>go to <strong>Add Friend</strong>, then <strong>Search with Friend Code</strong></li>
          <li>type in the code above and send the request</li>
        </ol>
        <p role="status">waiting for your friend request. this page updates by itself.</p>
        <p class="quiet">if you sent a request before opening this page, cancel it and send a new one.</p>
        <form method="post" action="/link/cancel"><button class="btn second">use a different code</button></form>
      </div>
    </div>
    <script src="${liveUrl}"></script>`;
}

/** What Slack is showing for them, if we set it. */
export const shownStatus = (link: Link, now: number) =>
  link.state !== 'paused' && link.lastRequested && (link.lastExpiresAt ?? 0) > now ? link.lastRequested : null;
export const titleOf = (status: string) => status.startsWith(PREFIX) ? status.slice(PREFIX.length) : status;

const HOUR = 60 * 60_000;
/** Short enough for a small tile. Rounds down. */
const shortTime = (ms: number) => ms >= HOUR ? `${Math.floor(ms / HOUR)}h` : `${Math.floor(ms / 60_000)}m`;

/** The edition they're playing. Nulls fall back to the game's own. */
interface Live {
  name: string | null;
  artUrl: string | null;
}

/** Names go on the first two, and on any without art. `controls` and `live` go on the first, while they're playing. */
function homeTiles(games: Tile[], controls: Html | null, live: Live): Html | string {
  if (!games.length) return '';
  const isPlaying = controls !== null;
  return html`<div class="tiles n${games.length}" data-first="${games[0]!.game.id}">${games.map(({ game, allTime }, i) => {
    const time = allTime === null ? '' : shortTime(allTime);
    const detail = i ? time : [isPlaying ? 'playing now' : '', time && `${time} so far`].filter(Boolean).join(', ');
    const name = i === 0 && isPlaying
      ? html`<h1>${live.name ?? game.name}</h1>`
      : html`<b class="${i > 1 && game.hasIcon ? 'sr' : ''}">${game.name}</b>`;
    const artUrl = (i === 0 && isPlaying && live.artUrl) || (game.hasIcon ? `/games/${game.id}/icon` : null);
    return html`<div class="tile ${artUrl ? 'has-art' : ''}">
        ${artUrl ? html`<img src="${artUrl}" alt="">` : ''}
        <div class="label"><div>${name}<span>${detail}</span></div>${i === 0 && controls ? controls : ''}</div>
      </div>`;
  })}</div>`;
}

/** `games` has the current one first. */
export function homePage(link: Link, games: Tile[], now: number, artUrl: string | null): Html {
  const paused = link.state === 'paused';
  const status = shownStatus(link, now);
  const name = link.lastRequestedEmoji ?? EMOJI;
  const emoji = name === EMOJI
    ? '🎮'
    : link.lastEmojiUrl ? html`<img class="emoji" src="${link.lastEmojiUrl}" alt="${name}" title="${name}">` : name;
  const controls = status
    ? html`<div class="controls">
        <a class="control" href="${gamesUrl(games[0]?.game.name ?? titleOf(status), PAGE_SIZE)}">${emoji} <span>change emoji</span></a>
        <form method="post" action="/pause"><button class="control">${icon('pause-fill')}<span>pause</span></button></form>
      </div>`
    : null;

  return html`
    <div id="live" data-page="account" data-every="10">
      ${homeTiles(games, controls, { name: link.lastGameName, artUrl })}
      ${status
        ? ''
        : html`<div class="now">
            ${paused
              ? html`<h1>paused</h1><p class="quiet">your slack status won't change until you resume</p>
                <form method="post" action="/resume"><button class="btn">resume</button></form>`
              : html`<h1>not playing anything</h1>
                <p class="quiet">start a game and it shows up here within a minute. if it doesn't, let friends see your online status in your switch settings</p>
                <form method="post" action="/pause"><button class="control">${icon('pause-fill')}<span>pause</span></button></form>`}
          </div>`}
      ${games.some((g) => g.sinceRecording) ? html`<p class="small quiet part">some times only count what nsslack has seen</p>` : ''}
    </div>
    <script src="${liveUrl}"></script>`;
}

export function switchPage({ nickname, codeLast4, slackName }: Link, notice?: Html): Html {
  return html`
    ${notice ? note(notice) : ''}
    <h1>my switch</h1>
    <dl class="facts part">
      <dt>name</dt><dd>${nickname ?? 'not linked yet'}</dd>
      ${codeLast4 ? html`<dt>friend code ends in</dt><dd>${codeLast4}</dd>` : ''}
    </dl>
    <div class="part stack">
      <h2>slack account</h2>
      <p>${slackName ?? 'name not found yet'}</p>
      <p>your switch, history and settings move to the new account. your profile link changes, and your old account is signed out.</p>
      <p>slack uses the account your browser is signed in to, so switch there first.</p>
      <p><a class="btn" href="/slack/change">change slack account</a></p>
    </div>
    <details class="part">
      <summary class="danger">disconnect</summary>
      <div class="stack">
        <p>this takes your game off slack, unfriends the bot and deletes your data, including your history and api key. you can't undo it.</p>
        <form method="post" action="/disconnect"><button class="btn delete">disconnect and delete my data</button></form>
      </div>
    </details>`;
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
  rejected: html`slack doesn't have that emoji, so it shows the controller`,
  rejectedForDefault: html`slack doesn't have that emoji, so it shows your default`,
};

export const wordingError = html`put {game} in it once, and keep it under ${MAX_WORDING} characters`;

/** games.js adds the suggestions and the picture. */
const emojiField = (id: string, value: string, fallback: string, error?: Html) => html`
        <div class="pick">
          <input class="input" id="${id}" name="${id}" value="${value}" data-emoji
            placeholder="${fallback}" maxlength="130" autocomplete="off" autocapitalize="none" spellcheck="false"
            ${error ? html`aria-invalid="true" aria-describedby="error-${id}"` : ''}>
          <span class="preview" aria-hidden="true"></span>
        </div>
        ${error ? html`<p class="error" id="error-${id}">${error}</p>` : ''}`;

export interface GameSettings {
  emoji: string;
  emojiError?: Html;
  wording: string;
  wordingError?: Html;
}

const settingsFields = ({ emoji, emojiError, wording, wordingError: error }: GameSettings) => html`
  <div class="defaults">
    <div>
      <label for="default">default emoji</label>
      ${emojiField('default', emoji, EMOJI, emojiError)}
      <p class="small quiet">for games without their own</p>
    </div>
    <div>
      <label for="wording">status text</label>
      <input class="input" id="wording" name="wording" value="${wording}" placeholder="${WORDING}" maxlength="${MAX_WORDING}" autocomplete="off"
        aria-describedby="wording-hint${error ? ' error-wording' : ''}" ${error ? 'aria-invalid="true"' : ''}>
      ${error ? html`<p class="error" id="error-wording">${error}</p>` : ''}
      <p class="small quiet" id="wording-hint">{game} turns into the game's name, like "losing at {game}"</p>
    </div>
  </div>`;

const gameRow = (fallback: string) => ({ id, name, hasIcon, hidden, emoji, error }: GameRow): Html => {
  return html`
    <li class="game">
      ${art({ id, hasIcon })}
      <label for="e-${id}">${name}</label>
      <div class="set">
        ${emojiField(`e-${id}`, emoji, fallback, error)}
      </div>
      <label class="hide" for="h-${id}"><input type="checkbox" id="h-${id}" name="h-${id}" ${hidden ? 'checked' : ''}> hide<span class="sr"> ${name}</span></label>
    </li>`;
};

interface GamesView {
  games: GameRow[];
  q: string;
  show: number;
  hasMore: boolean;
  saved?: boolean;
  /** Shown for games without their own emoji. */
  fallback: string;
  /** Left out while searching. */
  settings: GameSettings | null;
  /** What's shown hasn't been saved. */
  unsaved?: boolean;
}

/** Link back to the same search, showing this many. */
export function gamesUrl(q: string, show: number, saved = false): string {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (show > PAGE_SIZE) params.set('show', String(show));
  if (saved) params.set('saved', '1');
  return params.size ? `/games?${params}` : '/games';
}

export function gamesPage({ games, q, show, hasMore, saved, unsaved, fallback, settings }: GamesView): Html {
  return html`
    ${saved ? note(html`saved. if you're playing now, slack catches up within a minute`) : ''}
    <div class="head">
      <h1>games</h1>
      ${games.length || q
        ? html`<form class="find" method="get" action="/games" role="search">
            <input class="input" type="search" name="q" value="${q}" placeholder="find a game" aria-label="find a game" maxlength="100">
            <button class="btn second">search</button>
          </form>`
        : ''}
    </div>
    ${games.length
      ? html`<p>choose the emoji slack shows for each game. hidden games stay out of your status and history.</p>
        <form class="part" id="games" method="post" action="/games" ${unsaved ? 'data-unsaved' : ''}>
          <input type="hidden" name="q" value="${q}">
          <input type="hidden" name="show" value="${show}">
          <p class="note" id="emoji-sign-in" hidden>to see the slack's custom emojis here, <a href="/slack/start">sign in with slack again</a></p>
          ${settings ? settingsFields(settings) : ''}
          <ul class="rows games">${games.map(gameRow(fallback))}</ul>
          ${hasMore ? html`<a class="btn second more" id="more" href="${gamesUrl(q, show + PAGE_SIZE)}">show more</a>` : ''}
          <ul class="suggestions" id="suggestions" role="listbox" aria-label="emojis" hidden></ul>
          <div class="savebar" id="savebar"><button class="btn">save changes</button></div>
        </form>
        <script src="${gamesJsUrl}"></script>`
      : q
        ? html`<p>nothing called "${q}". <a href="/games">see all games</a></p>`
        : html`<p class="quiet">no games yet. they show up after someone plays them</p>`}`;
}

export function errorPage(title: string, message: Html): Html {
  return html`
    <div class="stack">
      <h1>${title}</h1>
      <p>${message}</p>
      <p><a class="btn" href="/">go to the home page</a></p>
    </div>`;
}
