import { describe, expect, it } from 'vitest';
import { buildHistory, createZone, formatDuration } from '../src/history.js';
import type { HistoryData } from '../src/types.js';

const at = (iso: string) => Date.parse(iso);
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = at('2027-01-15T20:00:00Z'); // Friday
const utc = createZone('UTC')!;

const data = (...rows: [gameId: string, start: string, minutes: number, patch?: object][]): HistoryData => ({
  sessions: rows.map(([gameId, start, minutes, patch], id) => ({
    id, gameId, startedAt: at(start), lastSeenAt: at(start) + minutes * MIN, endedAt: at(start) + minutes * MIN,
    approximate: false, final: false, game: { id: gameId, name: gameId, hasIcon: false }, ...patch,
  })),
  totals: new Map(),
});
const build = (d: HistoryData, o: { week?: string; gameId?: string; zone?: string; now?: number } = {}) =>
  buildHistory(d, { now: NOW, ...o, zone: createZone(o.zone ?? 'UTC')! })!;

describe('zones', () => {
  it('rejects made-up names', () => expect(createZone('Mars/Base')).toBeNull());
  it('handles short and long days', () => {
    const london = createZone('Europe/London')!;
    expect(london.startOf('2026-03-30') - london.startOf('2026-03-29')).toBe(23 * HOUR);
    expect(london.startOf('2026-10-26') - london.startOf('2026-10-25')).toBe(25 * HOUR);
  });
  it('copes when midnight is skipped', () =>
    expect(createZone('America/Santiago')!.startOf('2026-09-06')).toBe(at('2026-09-06T04:00:00Z')));
  it('formats times', () => {
    expect(createZone('Asia/Kolkata')!.timeOf(at('2027-01-15T18:30:00Z'))).toBe('00:00');
    expect(utc.dateOf(NOW)).toBe('2027-01-15');
  });
});

it.each([[0, 'under 1m'], [47.9, '47m'], [89, '1h 29m'], [84 * 60, '84h']])('formats %d minutes', (minutes, text) =>
  expect(formatDuration(minutes * MIN)).toBe(text));

describe('buildHistory', () => {
  it('splits midnight between days but lists the session once', () => {
    const { days, total } = build(data(['a', '2027-01-13T23:30:00Z', 90]));
    expect(days.map((d) => d.total / MIN)).toEqual([0, 0, 30, 60, 0, 0, 0]);
    expect(days.map((d) => d.sessions.length)).toEqual([0, 0, 1, 0, 0, 0, 0]);
    expect(total).toBe(90 * MIN);
    expect(days.map((d) => d.games.map((g) => g.total / MIN))).toEqual([[], [], [30], [60], [], [], []]);
  });
  it("puts a day's longest game first", () =>
    expect(build(data(['a', '2027-01-13T10:00:00Z', 5], ['b', '2027-01-13T12:00:00Z', 9], ['a', '2027-01-13T14:00:00Z', 5])).days[2]!.games
      .map((g) => [g.game.id, g.total / MIN])).toEqual([['a', 10], ['b', 9]]));
  it("uses the viewer's days", () =>
    expect(build(data(['a', '2027-01-13T23:30:00Z', 10]), { zone: 'Asia/Tokyo' }).days[3]!.total).toBe(10 * MIN));
  it('compares with the same point last week', () => {
    const d = data(['b', '2027-01-01T19:00:00Z', 5], ['a', '2027-01-08T19:00:00Z', 120], ['a', '2027-01-15T18:00:00Z', 90]);
    expect(build(d).change).toBe(30 * MIN);
    expect(build(data(['a', '2027-01-15T18:00:00Z', 90])).change).toBeNull();
  });
  it('only compares with a week it recorded from the start', () => {
    const d = data(['a', '2027-01-07T19:00:00Z', 60], ['a', '2027-01-15T18:00:00Z', 90]);
    expect(build(d)).toMatchObject({ change: null, previous: '2027-01-04' });
  });
  it('compares a new game with none last week', () => {
    const d = data(['b', '2027-01-01T19:00:00Z', 60], ['a', '2027-01-15T18:00:00Z', 90]);
    expect(build(d, { gameId: 'a' }).change).toBe(90 * MIN);
  });
  it('compares past weeks in full', () => {
    const d = data(['a', '2026-12-20T19:00:00Z', 5], ['a', '2027-01-03T19:00:00Z', 60], ['a', '2027-01-10T21:00:00Z', 90]);
    expect(build(d, { week: '2027-01-06' })).toMatchObject({ week: '2027-01-04', change: 30 * MIN, previous: '2026-12-28', next: '2027-01-11', isCurrent: false });
  });
  it.each(['2026-99-99', '2028-01-01', 'x', '2027-02-30', '0000-01-01'])('shows this week for %s', (week) =>
    expect(build(data(['a', '2027-01-15T18:00:00Z', 1]), { week })).toMatchObject({ week: '2027-01-11', isCurrent: true, next: null, previous: null }));
  it('knows running from interrupted', () => {
    const running = (minutes: number) => build(data(['a', '2027-01-15T19:00:00Z', minutes, { endedAt: null }])).days[4]!.sessions[0];
    expect(running(59)).toMatchObject({ running: true, approximate: false });
    expect(running(30)).toMatchObject({ running: false, approximate: true, endedAt: at('2027-01-15T19:30:00Z') });
  });
  it('ranks games and prefers the larger total', () => {
    const d = data(['a', '2027-01-14T10:00:00Z', 30], ['b', '2027-01-14T12:00:00Z', 60]);
    d.totals.set('a', { minutes: 600, firstPlayedAt: 1000 }).set('b', { minutes: 10, firstPlayedAt: null });
    expect(build(d).games).toMatchObject([
      { game: { id: 'b' }, week: 60 * MIN, allTime: 60 * MIN, sinceRecording: false },
      { game: { id: 'a' }, week: 30 * MIN, allTime: 600 * MIN, sinceRecording: false },
    ]);
    expect(build(d, { gameId: 'a' })).toMatchObject({ total: 30 * MIN, games: [{}], game: { firstPlayedAt: 1000 } });
  });
  it('says when a total only counts recorded play', () =>
    expect(build(data(['a', '2027-01-14T10:00:00Z', 30])).games[0]).toMatchObject({ allTime: 30 * MIN, sinceRecording: true }));
  it('returns null for an unknown game', () => {
    expect(buildHistory(data(['a', '2027-01-14T10:00:00Z', 30]), { now: NOW, zone: utc, gameId: 'nope' })).toBeNull();
  });
  it('finds trends across midnight from five sessions', () => {
    const rows = [10, 11, 12, 13].map((day) => ['a', `2027-01-${day}T22:00:00Z`, 180] as [string, string, number]);
    expect(build(data(...rows)).trends).toBeNull();
    expect(build(data(...rows, ['a', '2027-01-09T22:00:00Z', 60])).trends)
      .toEqual({ fromHour: 22, toHour: 1, longest: 180 * MIN, average: 156 * MIN });
  });
  it('ignores sessions older than 30 days in trends', () => {
    const rows = [1, 2, 3, 4, 5].map((day) => ['a', `2026-12-0${day}T22:00:00Z`, 60] as [string, string, number]);
    expect(build(data(...rows)).trends).toBeNull();
  });
  it('copes with no sessions', () => expect(build(data())).toMatchObject({ total: 0, games: [], trends: null, change: null, previous: null }));
});
