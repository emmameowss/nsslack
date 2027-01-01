import { html } from 'hono/html';
import { formatDuration } from './history.js';
import { dayName, zoneUrl } from './history-page.js';
import { art, face, liveUrl, note, profileUrl, tiles, type Html } from './pages.js';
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
  <li class="row">
    ${art(game)}
    <div class="what">${game.name}${together ? html`<p class="small quiet">you both play</p>` : ''}</div>
    <span class="nowrap small">${detail}</span>
  </li>`;

const gameLists = ({ mostPlayed, recent }: Profile, today: string) => mostPlayed.length
  ? html`<div class="pair">
      <section class="part">
        <h2>most played</h2>
        <ul class="rows">${mostPlayed.map((g) =>
          gameRow(g.game, g.together, `${formatDuration(g.allTime)}${g.sinceRecording ? '*' : ''}`))}</ul>
        ${mostPlayed.some((g) => g.sinceRecording) ? html`<p class="small quiet">* only what nsslack has seen</p>` : ''}
      </section>
      <section class="part">
        <h2>recently played</h2>
        <ul class="rows">${recent.map((g) => {
          const isOld = Date.parse(today) - Date.parse(g.date) > YEAR_AFTER;
          return gameRow(g.game, g.together, `${dayName(g.date, today)}${isOld ? ` ${g.date.slice(0, 4)}` : ''}`);
        })}</ul>
      </section>
    </div>`
  : html`<section class="part"><h2>most played</h2><p class="quiet">nothing here yet</p></section>`;

const check = (name: string, checked: boolean, label: string, hint: string) => html`
  <div class="choice">
    <input type="checkbox" id="${name}" name="${name}" ${checked ? 'checked' : ''} aria-describedby="${name}-hint">
    <label for="${name}">${label}</label>
    <p class="small quiet" id="${name}-hint">${hint}</p>
  </div>`;

const settingsForm = ({ bio, showPlaying, showHistory, isPublic, tooLong }: NonNullable<ProfilePageOptions['settings']>) => html`
  <form class="part stack sharing" method="post" action="/profile">
    <h2>what you share</h2>
    <div>
      <label for="bio">bio</label>
      <input class="input" id="bio" name="bio" value="${bio ?? ''}" autocomplete="off"
        ${tooLong ? html`aria-invalid="true" aria-describedby="bio-error"` : ''}>
      ${tooLong ? html`<p class="error" id="bio-error">that's too long. use ${MAX_BIO} characters or fewer</p>` : ''}
    </div>
    ${check('playing', showPlaying, "show what i'm playing", "anyone signed in here can see your name and what you're playing. hidden games don't show up")}
    ${check('history', showHistory, 'show my history', 'anyone signed in here can see your name, your games and exactly when you played, including everything so far. hidden games stay hidden')}
    ${check('public', isPublic, 'make my profile public', 'anyone with the link can see this page, but not the times you played. this includes anything you share later. you need to share at least one of the two above')}
    <button class="btn">save changes</button>
  </form>`;

export function profilePage({ name, avatarUrl, bio, playing, profile, today, historyUrl, settings }: ProfilePageOptions): Html {
  return html`
    ${settings?.saved ? note(html`saved`) : ''}
    <div class="${profile ? 'columns' : ''}">
    <div>
    <div class="person">
      ${face(name, avatarUrl, 'big')}
      <div><h1>${name}</h1>${bio ? html`<p>${bio}</p>` : ''}</div>
    </div>
    ${settings && !settings.isShared ? html`<p class="quiet">only you can see this page. share something below to let others see it</p>` : ''}
    ${playing
      ? html`<div class="part" id="live" data-page="profile" data-every="10">${playing.game
          ? html`<p class="person">${art(playing.game)}<span>playing <b>${playing.game.name}</b> now</span></p>`
          : html`<p class="quiet">not playing anything right now</p>`}</div>
        <script src="${liveUrl}"></script>`
      : ''}
    </div>
    ${profile
      ? html`<div class="theirs">
          ${tiles(profile.mostPlayed.map((g) => g.game))}
          ${gameLists(profile, today)}
          ${historyUrl ? html`<p class="part"><a href="${historyUrl}">see full history</a></p>` : ''}
        </div>`
      : ''}
    ${settings ? settingsForm(settings) : ''}
    </div>
    ${profile ? html`<script src="${zoneUrl}"></script>` : ''}`;
}

export function peoplePage(people: Person[], ownId: string): Html {
  return html`
    <div class="head"><h1>people</h1></div>
    <div id="live" data-page="people" data-every="10">
      ${people.length
        ? html`<ul class="people">${people.map(({ userId, name, avatarUrl, game }) => html`
            <li class="row">
              ${face(name, avatarUrl)}
              <div class="what"><a class="plain" href="${profileUrl(userId)}"><b>${name}</b></a>
                <p class="small quiet">${game ? `playing ${game.name}` : 'not playing'}</p></div>
              ${game ? art(game) : ''}
            </li>`)}</ul>`
        : html`<p class="quiet">nobody else is sharing yet. <a href="${profileUrl(ownId)}">choose what you share</a></p>`}
    </div>
    <script src="${liveUrl}"></script>`;
}
