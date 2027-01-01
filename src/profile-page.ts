import { html } from 'hono/html';
import { formatDuration } from './history.js';
import { dayName, zoneUrl } from './history-page.js';
import { avatar, card, gameIcon, liveUrl, profileUrl, type Html } from './pages.js';
import { MAX_BIO, type Profile } from './profile.js';
import type { Game, Link, Person } from './types.js';

/** Dates older than this show their year. */
const YEAR_AFTER = 300 * 24 * 60 * 60_000;

export type Settings = Pick<Link, 'bio' | 'showPlaying' | 'showHistory' | 'isPublic'>;

export interface ProfilePageOptions {
  name: string;
  avatarUrl: string | null;
  bio: string | null;
  /** Null if they don't share it. */
  playing: { game: Game | null } | null;
  /** Null if they don't share their history. */
  profile: Profile | null;
  today: string;
  historyUrl: string | null;
  /** Only on your own. */
  settings: (Settings & { isShared: boolean; tooLong: boolean; saved: boolean }) | null;
}

const gameRow = (game: Game, together: boolean, detail: string) => html`
  <li class="d-flex align-items-center gap-3 border-top py-3">
    ${gameIcon(game)}
    <div class="flex-fill text-break">${game.name}
      ${together ? html`<div class="small text-body-secondary">you both play</div>` : ''}</div>
    <div class="small text-nowrap">${detail}</div>
  </li>`;

const gameCards = ({ mostPlayed, recent }: Profile, today: string) => mostPlayed.length
  ? html`
    <div class="mt-3">${card(html`
      <h2 class="h6">most played</h2>
      <ul class="list-unstyled mb-0">${mostPlayed.map((g) =>
        gameRow(g.game, g.together, `${formatDuration(g.allTime)}${g.sinceRecording ? '*' : ''}`))}</ul>
      ${mostPlayed.some((g) => g.sinceRecording) ? html`<p class="small text-body-secondary mb-0">* only what nsslack has seen</p>` : ''}`)}</div>
    <div class="mt-3">${card(html`
      <h2 class="h6">recently played</h2>
      <ul class="list-unstyled mb-0">${recent.map((g) => {
        const isOld = Date.parse(today) - Date.parse(g.date) > YEAR_AFTER;
        return gameRow(g.game, g.together, `${dayName(g.date, today)}${isOld ? ` ${g.date.slice(0, 4)}` : ''}`);
      })}</ul>`)}</div>`
  : html`<div class="mt-3">${card(html`<h2 class="h6">most played</h2><p class="mb-0 text-body-secondary">nothing yet</p>`)}</div>`;

const check = (name: string, checked: boolean, label: string, hint: string) => html`
  <div class="form-check mb-3">
    <input class="form-check-input" type="checkbox" id="${name}" name="${name}" ${checked ? 'checked' : ''} aria-describedby="${name}-hint">
    <label class="form-check-label" for="${name}">${label}</label>
    <div class="small text-body-secondary" id="${name}-hint">${hint}</div>
  </div>`;

const settingsCard = ({ bio, showPlaying, showHistory, isPublic, tooLong }: NonNullable<ProfilePageOptions['settings']>) => card(html`
  <h2 class="h6">what you share</h2>
  <form method="post" action="/profile">
    <label class="form-label" for="bio">bio</label>
    <input class="form-control ${tooLong ? 'is-invalid' : ''}" id="bio" name="bio" value="${bio ?? ''}" autocomplete="off"
      ${tooLong ? html`aria-invalid="true" aria-describedby="bio-error"` : ''}>
    ${tooLong ? html`<div class="invalid-feedback" id="bio-error">that's too long, ${MAX_BIO} characters at most</div>` : ''}
    <div class="mt-3">
      ${check('playing', showPlaying, "show what i'm playing", "anyone signed in here can see your name and what you're playing. hidden games don't show up")}
      ${check('history', showHistory, 'show my history', 'anyone signed in here can see your name, your games and exactly when you played, including everything so far. hidden games stay hidden')}
      ${check('public', isPublic, 'make my profile public', "anyone with the link can see this page without signing in, but not exactly when you played. anything you share later shows up too. only works if you share one of those")}
    </div>
    <button class="btn btn-primary w-100">save</button>
  </form>`);

export function profilePage({ name, avatarUrl, bio, playing, profile, today, historyUrl, settings }: ProfilePageOptions): Html {
  return html`
    ${settings?.saved ? html`<div class="alert alert-info" role="alert">saved</div>` : ''}
    ${card(html`
      <h1 class="h4 text-break">${avatar(avatarUrl)} ${name}</h1>
      ${bio ? html`<p class="text-break">${bio}</p>` : ''}
      ${playing
        ? html`<div id="live" data-page="profile" data-every="10">${playing.game
            ? html`<div class="d-flex align-items-center gap-3">${gameIcon(playing.game)}
                <div class="text-break">${playing.game.name}<div class="small text-body-secondary">playing now</div></div></div>`
            : html`<p class="mb-0 text-body-secondary">not playing anything right now</p>`}</div>
          <script src="${liveUrl}"></script>`
        : ''}
      ${settings && !settings.isShared
        ? html`<p class="mb-0 text-body-secondary">only you can see this. share something below and others can too</p>`
        : ''}`)}
    ${profile ? gameCards(profile, today) : ''}
    ${historyUrl ? html`<a class="btn btn-outline-secondary w-100 mt-3" href="${historyUrl}">see full history</a>` : ''}
    ${settings ? html`<div class="mt-3">${settingsCard(settings)}</div>` : ''}
    ${profile ? html`<script src="${zoneUrl}"></script>` : ''}`;
}

export function peoplePage(people: Person[], ownId: string): Html {
  return card(html`
    <h1 class="h4">people</h1>
    <p class="small"><a href="${profileUrl(ownId)}">your profile</a></p>
    <div id="live" data-page="people" data-every="10">
      ${people.length
        ? html`<ul class="list-unstyled mb-0">${people.map(({ userId, name, avatarUrl, game }) => html`
            <li class="border-top py-3 text-break">
              ${avatar(avatarUrl)} <a class="link-body-emphasis text-decoration-none" href="${profileUrl(userId)}">${name}</a>
              ${game ? html`<div class="small text-body-secondary">playing ${game.name}</div>` : ''}
            </li>`)}</ul>`
        : html`<p class="mb-0 text-body-secondary">nobody else is sharing yet</p>`}
    </div>
    <script src="${liveUrl}"></script>`);
}
