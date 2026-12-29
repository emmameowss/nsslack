import { html } from 'hono/html';
import { assetUrl, icon } from './assets.js';
import { formatDuration, type HistoryView, type SessionView, type Zone } from './history.js';
import type { Sharer } from './types.js';
import { card, gameIcon, type Html } from './pages.js';

const historyUrl = assetUrl('history.js');
const MAX_BAR = 7;
const DAY = 24 * 60 * 60_000;

export interface HistoryPageOptions {
  view: HistoryView;
  zone: Zone;
  /** False if we don't know theirs, so times are in UTC. */
  zoneKnown: boolean;
  basePath: string;
  now: number;
  /** Null on your own page. */
  owner: string | null;
  /** Null on someone else's. */
  sharing: { on: boolean; people: Sharer[] } | null;
}

const dateText = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(Date.parse(date)).replaceAll(',', '').toLowerCase();
const weekday = (date: string) => dateText(date, { weekday: 'short' });
const shortDate = (date: string) => dateText(date, { day: 'numeric', month: 'short' });
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

function changeText({ change, isCurrent }: HistoryView): string {
  if (change === null) return '';
  const than = isCurrent ? 'at this point last week' : 'the week before';
  if (Math.abs(change) < 60_000) return `same as ${than}`;
  return `${formatDuration(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than ${than}`;
}

const sharingCards = ({ on, people }: { on: boolean; people: Sharer[] }) => html`
  ${people.length ? html`<div class="mt-3">${card(html`
    <h2 class="h6">people</h2>
    <ul class="list-unstyled mb-0">${people.map(({ userId, name, avatarUrl }) => html`
      <li class="py-1 text-break">${avatarUrl ? html`<img class="avatar rounded" src="${avatarUrl}" alt="">` : ''}
        <a href="/history/${encodeURIComponent(userId)}">${name}</a></li>`)}
    </ul>`)}</div>` : ''}
  <div class="mt-3">${card(html`
    <h2 class="h6">sharing</h2>
    <form method="post" action="/history">
      <p class="small text-body-secondary">${on
        ? "anyone signed in here can see this. hidden games don't show up"
        : 'only you can see this. if you turn sharing on, anyone signed in here can see your name, your games and exactly when you played, including everything so far. hidden games stay hidden'}</p>
      <button class="btn ${on ? 'btn-outline-secondary' : 'btn-primary'} w-100" name="show" value="${on ? '0' : '1'}">
        ${on ? 'stop sharing' : 'let others see my history'}
      </button>
    </form>`)}</div>`;

export function historyPage({ view, zone, zoneKnown, basePath, now, owner, sharing }: HistoryPageOptions): Html {
  const { days, games, trends, game } = view;
  const url = (o: { week?: string | null; game?: string | null }) => {
    const params = new URLSearchParams();
    if (o.week) params.set('week', o.week);
    if (o.game) params.set('game', o.game);
    return params.size ? `${basePath}?${params}` : basePath;
  };
  const heading = owner ? html`${owner}'s history` : 'history';
  const week = view.isCurrent ? null : view.week;
  const gameId = game?.game.id;
  const most = Math.max(...days.map((day) => day.total));
  const listed = days.filter((day) => day.sessions.length).reverse();
  const dayName = (date: string) => {
    if (date === zone.dateOf(now)) return 'today';
    if (Date.parse(zone.dateOf(now)) - Date.parse(date) === DAY) return 'yesterday';
    return `${weekday(date)} ${shortDate(date)}`;
  };

  const session = (s: SessionView) => html`
    <li class="d-flex align-items-center gap-3 border-top py-3">
      ${gameIcon(s.game)}
      <div class="flex-fill text-break">
        <a class="link-body-emphasis text-decoration-none" href="${url({ week, game: s.game.id })}">${s.game.name}</a>
        <div class="small text-body-secondary">${s.approximate ? '~' : ''}${zone.timeOf(s.startedAt)} – ${s.running ? 'now' : zone.timeOf(s.endedAt)}</div>
      </div>
      <div class="small text-nowrap">${formatDuration(s.endedAt - s.startedAt)}</div>
    </li>`;

  const summary = html`
    <h1 class="h4">${game ? game.game.name : heading}</h1>
    ${game
      ? html`<p class="small text-body-secondary">${game.firstPlayedAt
          ? `first played ${dateText(zone.dateOf(game.firstPlayedAt), { day: 'numeric', month: 'short', year: 'numeric' })} · `
          : ''}<a href="${url({ week })}">${owner ? html`all of ${owner}'s games` : 'all games'}</a></p>`
      : ''}
    <nav class="d-flex justify-content-between align-items-center small my-3" aria-label="weeks">
      <span class="week-link">${view.previous ? html`<a href="${url({ week: view.previous, game: gameId })}" aria-label="week before">${icon('chevron-left')}</a>` : ''}</span>
      <span>${view.isCurrent ? 'this week' : `${shortDate(days[0]!.date)} – ${shortDate(days[6]!.date)}`}</span>
      <span class="week-link text-end">${view.next ? html`<a href="${url({ week: view.next, game: gameId })}" aria-label="week after">${icon('chevron-right')}</a>` : ''}</span>
    </nav>
    <p class="mb-3"><span class="fs-3 fw-medium">${view.total ? formatDuration(view.total) : '0m'}</span>
      <span class="small text-body-secondary d-block">${changeText(view)}</span></p>
    <ul class="list-unstyled small mb-0">
      ${days.map(({ date, total }) => html`
        <li class="chart-day">
          <span class="text-body-secondary">${weekday(date)}</span>
          <span class="text-primary text-truncate" aria-hidden="true">${total ? '▇'.repeat(Math.max(1, Math.round((total / most) * MAX_BAR))) : ''}</span>
          <span class="text-end">${total ? formatDuration(total) : '–'}</span>
        </li>`)}
    </ul>
    ${zoneKnown ? '' : html`<p class="small text-body-secondary mt-3 mb-0">times are in utc</p>`}`;

  const isEmpty = !games.length;
  return html`
    ${card(isEmpty
      ? html`<h1 class="h4">${heading}</h1><p class="mb-0 text-body-secondary">nothing yet${owner ? '' : ". play something and it'll show up here"}</p>`
      : summary)}
    ${isEmpty ? '' : html`
      <div class="mt-3">${card(html`
        ${listed.length
          ? listed.map((day, i) => html`
              <h2 class="h6 ${i ? 'mt-4' : ''}">${dayName(day.date)} <span class="text-body-secondary">· ${day.total ? formatDuration(day.total) : 'under 1m'}</span></h2>
              <ul class="list-unstyled mb-0">${day.sessions.map(session)}</ul>`)
          : html`<p class="mb-0 text-body-secondary">nothing this week</p>`}
        ${listed.some((day) => day.sessions.some((s) => s.approximate))
          ? html`<p class="small text-body-secondary border-top pt-3 mb-0">~ means nsslack lost track for a bit, so it's a best guess</p>`
          : ''}`)}</div>
      <div class="mt-3">${card(html`
        <h2 class="h6">most played</h2>
        <table class="table table-sm small mb-0">
          <thead><tr>
            <th class="fw-normal text-body-secondary" scope="col">game</th>
            <th class="fw-normal text-body-secondary text-end text-nowrap" scope="col">${view.isCurrent ? 'this week' : 'that week'}</th>
            <th class="fw-normal text-body-secondary text-end text-nowrap ps-4" scope="col">all time</th>
          </tr></thead>
          <tbody>${games.map((g) => html`<tr>
            <th class="fw-normal text-break" scope="row"><a class="link-body-emphasis text-decoration-none" href="${url({ week, game: g.game.id })}">${g.game.name}</a></th>
            <td class="text-end text-nowrap">${g.week ? formatDuration(g.week) : '–'}</td>
            <td class="text-end text-nowrap ps-4">${formatDuration(g.allTime)}${g.sinceRecording ? '*' : ''}</td>
          </tr>`)}</tbody>
        </table>
        ${games.some((g) => g.sinceRecording) ? html`<p class="small text-body-secondary mt-2 mb-0">* only what nsslack has seen</p>` : ''}`)}</div>
      ${trends ? html`<div class="mt-3">${card(html`
        <h2 class="h6">trends <span class="text-body-secondary">· last 30 days</span></h2>
        <dl class="trends small mb-0">
          <dt class="fw-normal text-body-secondary">usually play</dt><dd class="mb-0 text-end">${hour(trends.fromHour)} – ${hour(trends.toHour)}</dd>
          <dt class="fw-normal text-body-secondary">longest session</dt><dd class="mb-0 text-end">${formatDuration(trends.longest)}</dd>
          <dt class="fw-normal text-body-secondary">average session</dt><dd class="mb-0 text-end">${formatDuration(trends.average)}</dd>
        </dl>`)}</div>` : ''}`}
    ${sharing ? sharingCards(sharing) : ''}
    <script src="${historyUrl}"></script>`;
}
