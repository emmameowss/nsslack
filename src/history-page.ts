import { html } from 'hono/html';
import { assetUrl } from './assets.js';
import { formatDuration, groupByGame, type HistoryView, type SessionView, type Zone } from './history.js';
import { art, profileUrl, type Html } from './pages.js';

/** Saves the viewer's time zone. */
export const zoneUrl = assetUrl('history.js');
const DAY = 24 * 60 * 60_000;

export interface HistoryPageOptions {
  view: HistoryView;
  zone: Zone;
  /** False if we don't know theirs, so times are in UTC. */
  zoneKnown: boolean;
  basePath: string;
  now: number;
  /** Whose it is. Null on your own page. */
  owner: string | null;
  userId: string;
}

export const dateText = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(Date.parse(date)).replaceAll(',', '').toLowerCase();
const weekday = (date: string) => dateText(date, { weekday: 'short' });
const shortDate = (date: string) => dateText(date, { day: 'numeric', month: 'short' });
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

export function dayName(date: string, today: string): string {
  if (date === today) return 'today';
  if (Date.parse(today) - Date.parse(date) === DAY) return 'yesterday';
  return `${weekday(date)} ${shortDate(date)}`;
}

function changeText({ change, isCurrent }: HistoryView): string {
  if (change === null) return '';
  const than = isCurrent ? 'at this point last week' : 'the week before';
  if (Math.abs(change) < 60_000) return `same as ${than}`;
  return `${formatDuration(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than ${than}`;
}

const STACK_WIDTH = 100;
const STACK_HEIGHT = 140;
const GAP = 3;

/** A day's games piled up, taller for longer play. The day's total is in text below it. */
function dayStack(games: HistoryView['days'][number]['games'], most: number): Html {
  const room = STACK_HEIGHT - GAP * Math.max(0, games.length - 1);
  let bottom = STACK_HEIGHT;
  const blocks = games.map(({ game, total }) => {
    const height = Math.max(2, Math.floor((total / most) * room));
    const y = bottom - height;
    bottom = y - GAP;
    const box = html`x="0" y="${y}" width="${STACK_WIDTH}" height="${height}"`;
    return game.hasIcon
      ? html`<image href="/games/${game.id}/icon" ${box} preserveAspectRatio="xMidYMid slice"/>`
      : html`<rect class="bar" ${box}/>`;
  });
  return html`<svg viewBox="0 0 ${STACK_WIDTH} ${STACK_HEIGHT + 4}" aria-hidden="true">${blocks}<rect class="base" x="0" y="${STACK_HEIGHT + 2}" width="${STACK_WIDTH}" height="1"/></svg>`;
}

const DAY_MINUTES = 24 * 60;
/** So a few minutes still show. */
const MIN_BLOCK = 5;

/** Midnight to midnight, with a block for each time they played. The times are in text below it. */
function timeline(sessions: SessionView[], times: string[], zone: Zone): Html {
  const minuteOf = (ms: number) => {
    const [hours, minutes] = zone.timeOf(ms).split(':').map(Number);
    return hours! * 60 + minutes!;
  };
  return html`<svg class="timeline" viewBox="0 0 ${DAY_MINUTES} 10" preserveAspectRatio="none" aria-hidden="true">
      <rect class="track" width="${DAY_MINUTES}" height="10"/>
      ${[6, 12, 18].map((h) => html`<line x1="${h * 60}" x2="${h * 60}" y1="0" y2="10"/>`)}
      ${sessions.map((s, i) => {
        const from = minuteOf(s.startedAt);
        const to = zone.dateOf(s.endedAt) === zone.dateOf(s.startedAt) ? minuteOf(s.endedAt) : DAY_MINUTES;
        const width = Math.max(MIN_BLOCK, to - from);
        return html`<rect class="block" x="${Math.min(from, DAY_MINUTES - width)}" width="${width}" height="10"><title>${times[i]}</title></rect>`;
      })}
    </svg>`;
}

export function historyPage({ view, zone, zoneKnown, basePath, now, owner, userId }: HistoryPageOptions): Html {
  const { days, games, trends, game } = view;
  const url = (o: { week?: string | null; game?: string | null }) => {
    const params = new URLSearchParams();
    if (o.week) params.set('week', o.week);
    if (o.game) params.set('game', o.game);
    return params.size ? `${basePath}?${params}` : basePath;
  };
  const heading = owner ? html`<a href="${profileUrl(userId)}">${owner}</a>'s history` : 'history';
  const week = view.isCurrent ? null : view.week;
  const gameId = game?.game.id;
  const most = Math.max(...days.map((day) => day.total));
  const listed = days.filter((day) => day.sessions.length).reverse();
  const today = zone.dateOf(now);

  const gameRow = (newestFirst: SessionView[]) => {
    const sessions = newestFirst.toReversed();
    const { game } = sessions[0]!;
    const times = sessions.map((s) => `${s.approximate ? '~' : ''}${zone.timeOf(s.startedAt)} to ${s.running ? 'now' : zone.timeOf(s.endedAt)}`);
    return html`
      <li class="played">
        ${art(game)}
        <div><a class="plain" href="${url({ week, game: game.id })}"><b>${game.name}</b></a>
          <p class="quiet">${formatDuration(sessions.reduce((sum, s) => sum + s.endedAt - s.startedAt, 0))}</p></div>
        <div class="when">
          ${timeline(sessions, times, zone)}
          <p class="small quiet">${times.map((time, i) => html`<span class="nowrap">${time}${i < times.length - 1 ? ',' : ''}</span> `)}</p>
        </div>
      </li>`;
  };

  const title = game ? game.game.name : heading;
  const choose = owner ? '' : html`<p class="part"><a href="${profileUrl(userId)}">choose what you share</a></p>`;
  const script = html`<script src="${zoneUrl}"></script>`;
  if (!games.length) {
    return html`<div class="stack"><h1>${title}</h1><p class="quiet">nothing here yet. games show up after ${owner ? 'they' : 'you'} play them</p></div>${choose}${script}`;
  }

  return html`
    <div class="head">
      <h1>${title}</h1>
      <nav class="weeks" aria-label="weeks">
        ${view.previous ? html`<a href="${url({ week: view.previous, game: gameId })}">week before</a>` : ''}
        <span>${view.isCurrent ? 'this week' : `${shortDate(days[0]!.date)} to ${shortDate(days[6]!.date)}`}</span>
        ${view.next ? html`<a href="${url({ week: view.next, game: gameId })}">week after</a>` : ''}
      </nav>
    </div>
    ${game
      ? html`<p class="quiet">${game.firstPlayedAt
          ? `first played ${dateText(zone.dateOf(game.firstPlayedAt), { day: 'numeric', month: 'short', year: 'numeric' })}. `
          : ''}<a href="${url({ week })}">${owner ? html`see all of ${owner}'s games` : 'see all games'}</a></p>`
      : ''}
    <p><b>${view.total ? formatDuration(view.total) : 'no time'}</b> ${view.isCurrent ? 'this week' : 'that week'}${view.change === null ? '' : `, ${changeText(view)}`}</p>
    <div class="split">
      <div>
    <ul class="week part">${days.map((day) => html`
      <li>${dayStack(day.games, most)}<span class="${day.date === today ? '' : 'quiet'}">${day.date === today ? 'today' : weekday(day.date)}</span>
        <span>${day.total ? formatDuration(day.total) : day.date > today ? '' : 'none'}</span></li>`)}</ul>
    ${zoneKnown ? '' : html`<p class="small quiet part">times are in utc</p>`}
        ${listed.length
          ? listed.map((day) => html`<section class="part">
              <div class="day"><h2>${dayName(day.date, today)}</h2>
                <div class="hours" aria-hidden="true">${[0, 6, 12, 18].map((h) => html`<span>${hour(h)}</span>`)}</div></div>
              <ul class="rows">${[...groupByGame(day.sessions).values()].map(gameRow)}</ul></section>`)
          : html`<p class="part quiet">nothing played ${view.isCurrent ? 'this' : 'that'} week</p>`}
        ${listed.some((day) => day.sessions.some((s) => s.approximate))
          ? html`<p class="small quiet part">~ means nsslack lost track for a while, so the time is a best guess</p>`
          : ''}
      </div>
      <div>
        <section class="part">
          <h2>most played</h2>
          <table>
            <thead><tr><th scope="col">game</th><th scope="col">${view.isCurrent ? 'this week' : 'that week'}</th><th scope="col">all time</th></tr></thead>
            <tbody>${games.map((g) => html`<tr>
              <th scope="row"><a class="plain" href="${url({ week, game: g.game.id })}">${g.game.name}</a></th>
              <td>${g.week ? formatDuration(g.week) : 'none'}</td>
              <td>${formatDuration(g.allTime)}${g.sinceRecording ? '*' : ''}</td>
            </tr>`)}</tbody>
          </table>
          ${games.some((g) => g.sinceRecording) ? html`<p class="small quiet">* only what nsslack has seen</p>` : ''}
        </section>
        ${trends ? html`<section class="part">
          <h2>last 30 days</h2>
          <dl class="facts">
            <dt>usually plays</dt><dd>${hour(trends.fromHour)} to ${hour(trends.toHour)}</dd>
            <dt>longest session</dt><dd>${formatDuration(trends.longest)}</dd>
            <dt>average session</dt><dd>${formatDuration(trends.average)}</dd>
          </dl></section>` : ''}
        ${choose}
      </div>
    </div>
    ${script}`;
}
