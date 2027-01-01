import { html } from 'hono/html';
import { face, note, type Html } from './pages.js';
import type { Health, Link } from './types.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STALE_AFTER = 20 * MINUTE;
// Backups run daily, soon after midnight UTC.
const BACKUP_LATE_AFTER = 26 * HOUR;
const START_GRACE = 10 * MINUTE;

export interface AdminView {
  health: Health;
  lastBackupAt: number | null;
  startedAt: number;
  people: Link[];
  q: string;
  now: number;
  notice?: Html;
}

export const adminNotices: Record<string, Html> = {
  disconnected: html`they're disconnected and their data is deleted`,
  stuck: html`they're disconnected and their data is deleted. slack didn't answer, so their game status may still be there`,
  gone: html`they were already disconnected`,
};

/** Like "3 hours". Rounds down. */
export function spanText(ms: number): string {
  const [n, unit] = ms >= 24 * HOUR ? [ms / (24 * HOUR), 'day'] : ms >= HOUR ? [ms / HOUR, 'hour'] : ms >= MINUTE ? [ms / MINUTE, 'minute'] : [ms / 1000, 'second'];
  const whole = Math.max(0, Math.floor(n));
  return `${whole} ${unit}${whole === 1 ? '' : 's'}`;
}

interface Check {
  name: string;
  detail: string;
  /** Set if it needs attention. */
  problem?: string;
}

export function checksOf({ health, lastBackupAt, startedAt, now }: Pick<AdminView, 'health' | 'lastBackupAt' | 'startedAt' | 'now'>): Check[] {
  const { lastSuccessAt, nintendoError, retryAt, slackPausedUntil, failedUpdates } = health;
  const ago = (at: number) => `${spanText(now - at)} ago`;
  const isStarting = now - startedAt < START_GRACE;
  const answered = lastSuccessAt === null ? "hasn't answered since the server started" : `answered ${ago(lastSuccessAt)}`;
  const isStale = lastSuccessAt === null ? !isStarting : now - lastSuccessAt > STALE_AFTER;
  const isLimited = slackPausedUntil !== null && slackPausedUntil > now;
  const isLate = lastBackupAt === null ? !isStarting : now - lastBackupAt > BACKUP_LATE_AFTER;
  return [
    nintendoError
      ? {
          name: 'nintendo', problem: "can't reach nintendo, so statuses aren't updating",
          detail: `${answered}. ${retryAt !== null && retryAt > now ? `trying again in ${spanText(retryAt - now)}` : 'trying again now'} (${nintendoError})`,
        }
      : { name: 'nintendo', detail: answered, problem: isStale ? "nintendo hasn't been checked for a while, so statuses aren't updating" : undefined },
    isLimited
      ? { name: 'slack', detail: `limiting us for another ${spanText(slackPausedUntil - now)}`, problem: 'slack is limiting us, so statuses are paused' }
      : failedUpdates
        ? { name: 'slack', detail: `${failedUpdates} ${failedUpdates === 1 ? 'person' : 'people'} couldn't be updated in the last check`, problem: 'some slack statuses aren\'t updating' }
        : { name: 'slack', detail: 'no problems in the last check' },
    { name: 'last backup', detail: lastBackupAt === null ? 'none yet' : ago(lastBackupAt), problem: isLate ? 'the daily backup is late' : undefined },
    { name: 'server started', detail: ago(startedAt) },
  ];
}

const STATES = { connected: 'connected', paused: 'paused', waiting: 'waiting', new: 'no switch yet' } as const;

function detailOf({ state, waitingSince, lastStatusAt }: Link, now: number): string {
  if (state === 'waiting') return `no friend request yet, for ${spanText(now - (waitingSince ?? now))}`;
  if (state === 'paused') return "won't update until they resume";
  if (state === 'new') return 'signed in, but no friend code';
  return lastStatusAt === null ? 'no status updates yet' : `status updated ${spanText(now - lastStatusAt)} ago`;
}

export const adminNameOf = ({ slackName, userId }: Link) => slackName ?? userId;

function personRow(link: Link, now: number): Html {
  const name = adminNameOf(link);
  return html`
    <li class="row member">
      ${face(name, link.slackAvatarUrl)}
      <b class="what">${name}</b>
      <div class="state">${STATES[link.state]}<p class="small quiet">${detailOf(link, now)}</p></div>
      <details>
        <summary class="danger">disconnect<span class="sr"> ${name}</span></summary>
        <div class="stack">
          <p>this takes ${name}'s game off slack, unfriends the bot and deletes their data, including history. you can't undo it.</p>
          <form method="post" action="/admin/disconnect">
            <input type="hidden" name="user" value="${link.userId}">
            <button class="btn delete">disconnect ${name}</button>
          </form>
        </div>
      </details>
    </li>`;
}

/** Leaves out what people play, hide or had as their status. */
export function adminPage(view: AdminView): Html {
  const { people, q, now, notice } = view;
  const checks = checksOf(view);
  const problems = checks.flatMap(({ problem }) => problem ?? []);
  const found = people.filter((link) => adminNameOf(link).toLowerCase().includes(q.toLowerCase()));
  const counts = (Object.keys(STATES) as Link['state'][])
    .map((state) => [people.filter((link) => link.state === state).length, STATES[state]] as const)
    .filter(([count]) => count).map(([count, label]) => `${count} ${label}`).join(', ');
  return html`
    ${notice ? note(notice) : ''}
    <h1>admin</h1>
    <div class="part">
      ${problems.length
        ? problems.map((problem) => html`<p class="trouble">${problem}</p>`)
        : html`<p><b>${view.health.lastSuccessAt === null ? 'just started, waiting for nintendo' : 'everything is working'}</b></p>`}
      <dl class="facts checks">${checks.map(({ name, detail, problem }) =>
        html`<dt>${name}</dt><dd class="${problem ? 'trouble' : ''}">${detail}</dd>`)}</dl>
    </div>
    <div class="part">
      <div class="head">
        <div><h2>people</h2><p class="small quiet">${people.length} in total: ${counts}</p></div>
        <form class="find" method="get" action="/admin" role="search">
          <input class="input" type="search" name="q" value="${q}" placeholder="find someone" aria-label="find someone" maxlength="100">
          <button class="btn second">search</button>
        </form>
      </div>
      ${found.length
        ? html`<ul class="rows">${found.map((link) => personRow(link, now))}</ul>`
        : html`<p>nobody called "${q}". <a href="/admin">see everyone</a></p>`}
    </div>`;
}
