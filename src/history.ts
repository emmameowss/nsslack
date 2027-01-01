import { BREAK_MS } from './sessions.js';
import type { Game, GameTotal, HistoryData } from './types.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Every zone's offset is a multiple of this. */
const QUARTER = 15 * MINUTE;
const TREND_DAYS = 30;
const TREND_SESSIONS = 5;
const TREND_HOURS = 3;
const MAX_GAMES = 10;

export interface Zone {
  /** Like 2027-01-15. */
  dateOf(ms: number): string;
  /** First moment of that local day. */
  startOf(date: string): number;
  /** Like 19:02. */
  timeOf(ms: number): string;
  hourOf(ms: number): number;
}

/** Null if the name isn't a real zone. */
export function createZone(name: string): Zone | null {
  let format: Intl.DateTimeFormat;
  try {
    // Swedish dates look like 2027-01-15 19:02.
    format = new Intl.DateTimeFormat('sv-SE', { timeZone: name, dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return null;
  }
  const dateOf = (ms: number) => format.format(ms).slice(0, 10);
  const timeOf = (ms: number) => format.format(ms).slice(11, 16);
  return {
    dateOf,
    timeOf,
    hourOf: (ms) => Number(timeOf(ms).slice(0, 2)),
    startOf(date) {
      // Searching copes with days that have no midnight.
      const middle = Date.parse(date) / MINUTE;
      let before = middle - 15 * 60;
      let after = middle + 15 * 60;
      while (after - before > 1) {
        const half = Math.floor((before + after) / 2);
        if (dateOf(half * MINUTE) >= date) after = half;
        else before = half;
      }
      return after * MINUTE;
    },
  };
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 1) return 'under 1m';
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(' ');
}

export interface SessionView {
  game: Game;
  startedAt: number;
  endedAt: number;
  running: boolean;
  approximate: boolean;
}

export interface HistoryView {
  /** Its Monday. */
  week: string;
  isCurrent: boolean;
  /** Mondays to link to. Null if there's nothing there. */
  previous: string | null;
  next: string | null;
  total: number;
  /** Compared with the week before, up to the same point if this week isn't over. Null if we weren't recording for all of it. */
  change: number | null;
  /** Monday to Sunday. Sessions are under the day they started, newest first. */
  days: { date: string; total: number; sessions: SessionView[]; games: { game: Game; total: number }[] }[];
  games: { game: Game; week: number; allTime: number; sinceRecording: boolean }[];
  trends: { fromHour: number; toHour: number; longest: number; average: number } | null;
  /** Set when showing a single game. */
  game: { game: Game; firstPlayedAt: number | null } | null;
}

const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
const mondayOf = (date: string) => addDays(date, -((new Date(date).getUTCDay() + 6) % 7));

function isDate(text: string): boolean {
  if (!/^2\d{3}-\d{2}-\d{2}$/.test(text)) return false;
  const ms = Date.parse(text);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(text);
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const lengthOf = (s: SessionView) => s.endedAt - s.startedAt;
/** Time played between two moments. */
const playedIn = (sessions: SessionView[], from: number, to: number) =>
  sum(sessions.map((s) => Math.max(0, Math.min(s.endedAt, to) - Math.max(s.startedAt, from))));

function findTrends(sessions: SessionView[], zone: Zone, now: number): HistoryView['trends'] {
  const recent = sessions.filter((s) => !s.running && s.startedAt >= now - TREND_DAYS * DAY);
  if (recent.length < TREND_SESSIONS) return null;

  const hours = Array.from({ length: 24 }, () => 0);
  for (const { startedAt, endedAt } of recent) {
    for (let at = startedAt; at < endedAt;) {
      const next = Math.min(endedAt, (Math.floor(at / QUARTER) + 1) * QUARTER);
      hours[zone.hourOf(at)]! += next - at;
      at = next;
    }
  }
  const windows = hours.map((_, from) => sum(Array.from({ length: TREND_HOURS }, (_, i) => hours[(from + i) % 24]!)));
  const fromHour = windows.indexOf(Math.max(...windows));
  const lengths = recent.map(lengthOf);
  return {
    fromHour, toHour: (fromHour + TREND_HOURS) % 24, longest: Math.max(...lengths), average: sum(lengths) / lengths.length,
  };
}

export function toViews(data: HistoryData, now: number): SessionView[] {
  return data.sessions.map((s) => {
    const running = s.endedAt === null && now - s.lastSeenAt <= BREAK_MS;
    return {
      game: s.game, startedAt: s.startedAt, endedAt: s.endedAt ?? s.lastSeenAt, running,
      approximate: s.approximate || (s.endedAt === null && !running),
    };
  });
}

export function groupByGame(sessions: SessionView[]): Map<string, SessionView[]> {
  const byGame = new Map<string, SessionView[]>();
  for (const s of sessions) {
    const played = byGame.get(s.game.id);
    if (played) played.push(s);
    else byGame.set(s.game.id, [s]);
  }
  return byGame;
}

/** Nintendo's total, or what we've seen if it didn't say. */
export function allTimeOf(played: SessionView[], total?: GameTotal): { allTime: number; sinceRecording: boolean } {
  const minutes = total?.minutes ?? null;
  return { allTime: Math.max((minutes ?? 0) * MINUTE, sum(played.map(lengthOf))), sinceRecording: minutes === null };
}

/** Null if there are no sessions of that game. */
export function buildHistory(
  data: HistoryData, { now, zone, week: asked = '', gameId }: { now: number; zone: Zone; week?: string; gameId?: string },
): HistoryView | null {
  const sessions = toViews(data, now).filter((s) => gameId === undefined || s.game.id === gameId);
  if (gameId !== undefined && !sessions.length) return null;

  const today = zone.dateOf(now);
  const thisWeek = mondayOf(today);
  const week = isDate(asked) && mondayOf(asked) < thisWeek ? mondayOf(asked) : thisWeek;
  const isCurrent = week === thisWeek;
  const start = zone.startOf(week);
  const end = zone.startOf(addDays(week, 7));
  const hasOlder = sessions.some((s) => s.startedAt < start);
  const lastWeek = zone.startOf(addDays(week, -7));
  // Otherwise part of that week might not have been recorded.
  const canCompare = data.sessions.some((s) => s.startedAt < lastWeek);
  const total = playedIn(sessions, start, end);
  const compareTo = isCurrent ? zone.startOf(addDays(today, -7)) + now - zone.startOf(today) : start;

  const byGame = groupByGame(sessions);
  const games = [...byGame].map(([id, played]) => ({
    game: played[0]!.game,
    week: playedIn(played, start, end),
    ...allTimeOf(played, data.totals.get(id)),
  })).sort((a, b) => b.week - a.week || b.allTime - a.allTime).slice(0, MAX_GAMES);

  return {
    week,
    isCurrent,
    previous: hasOlder ? addDays(week, -7) : null,
    next: isCurrent ? null : addDays(week, 7),
    total,
    change: canCompare ? total - playedIn(sessions, lastWeek, compareTo) : null,
    days: Array.from({ length: 7 }, (_, i) => {
      const date = addDays(week, i);
      const from = zone.startOf(date);
      const to = zone.startOf(addDays(week, i + 1));
      return {
        date, total: playedIn(sessions, from, to),
        sessions: sessions.filter((s) => s.startedAt >= from && s.startedAt < to).reverse(),
        games: [...byGame.values()].map((played) => ({ game: played[0]!.game, total: playedIn(played, from, to) }))
          .filter((g) => g.total > 0).sort((a, b) => b.total - a.total),
      };
    }),
    games,
    trends: findTrends(sessions, zone, now),
    game: gameId === undefined ? null : { game: sessions[0]!.game, firstPlayedAt: data.totals.get(gameId)?.firstPlayedAt ?? null },
  };
}
