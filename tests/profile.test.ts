import { describe, expect, it } from 'vitest';
import { createZone } from '../src/history.js';
import { buildProfile, cleanBio, collection, playingNow } from '../src/profile.js';
import type { Game, HistoryData, Link } from '../src/types.js';

const MIN = 60_000;
const at = (iso: string) => Date.parse(iso);
const NOW = at('2027-01-15T20:00:00Z');

const data = (...rows: [gameId: string, start: string, minutes: number, patch?: object][]): HistoryData => ({
  sessions: rows.map(([gameId, start, minutes, patch], id) => ({
    id, gameId, startedAt: at(start), lastSeenAt: at(start) + minutes * MIN, endedAt: at(start) + minutes * MIN,
    approximate: false, final: false, game: { id: gameId, name: gameId, hasIcon: false }, ...patch,
  })),
  totals: new Map(),
});
const build = (d: HistoryData, o: { zone?: string; viewer?: HistoryData } = {}) =>
  buildProfile(d, { now: NOW, zone: createZone(o.zone ?? 'UTC')!, viewer: o.viewer ?? null });

describe('buildProfile', () => {
  it('sorts each list its own way', () => {
    const { mostPlayed, recent } = build(data(
      ['a', '2027-01-01T10:00:00Z', 90], ['b', '2027-01-02T10:00:00Z', 10], ['a', '2027-01-03T10:00:00Z', 30], ['c', '2027-01-04T10:00:00Z', 20]));
    expect(mostPlayed.map((g) => [g.game.id, g.allTime / MIN])).toEqual([['a', 120], ['c', 20], ['b', 10]]);
    expect(recent.map((g) => [g.game.id, g.date])).toEqual([['c', '2027-01-04'], ['a', '2027-01-03'], ['b', '2027-01-02']]);
  });
  it('stops at five', () => {
    const { mostPlayed, recent } = build(data(...['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => [id, `2027-01-0${i + 1}T10:00:00Z`, 60 - i] as [string, string, number])));
    expect(mostPlayed.map((g) => g.game.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(recent.map((g) => g.game.id)).toEqual(['f', 'e', 'd', 'c', 'b']);
  });
  it("uses nintendo's total if it has one", () => {
    const d = data(['a', '2027-01-01T10:00:00Z', 90], ['b', '2027-01-02T10:00:00Z', 10]);
    d.totals.set('b', { minutes: 500, firstPlayedAt: null });
    expect(build(d).mostPlayed).toMatchObject([
      { allTime: 500 * MIN, sinceRecording: false }, { allTime: 90 * MIN, sinceRecording: true },
    ]);
  });
  it("dates a game by when it ended, in the viewer's zone", () => {
    const d = data(['a', '2027-01-13T23:30:00Z', 60]);
    expect(build(d).recent[0]!.date).toBe('2027-01-14');
    expect(build(d, { zone: 'America/New_York' }).recent[0]!.date).toBe('2027-01-13');
  });
  it('dates a running game today', () =>
    expect(build(data(['a', '2027-01-15T19:00:00Z', 59, { endedAt: null }])).recent[0]!.date).toBe('2027-01-15'));
  it('marks games the viewer played too', () => {
    const d = data(['a', '2027-01-01T10:00:00Z', 90], ['b', '2027-01-02T10:00:00Z', 10]);
    const { mostPlayed, recent } = build(d, { viewer: data(['b', '2026-01-02T10:00:00Z', 10]) });
    expect(mostPlayed.map((g) => g.together)).toEqual([false, true]);
    expect(recent.map((g) => g.together)).toEqual([true, false]);
    expect(build(d).mostPlayed.some((g) => g.together)).toBe(false);
  });
  it('holds no exact times', () => {
    const { mostPlayed, recent } = build(data(['a', '2027-01-01T10:00:00Z', 90]));
    expect(Object.keys(mostPlayed[0]!).sort()).toEqual(['allTime', 'game', 'sinceRecording', 'together']);
    expect(Object.keys(recent[0]!).sort()).toEqual(['date', 'game', 'together']);
  });
});

it.each([
  ['  hi\r\n\tthere  ', 'hi there'],
  ['a\u202eb\u200bc\u0000d', 'a b c d'],
  ['👩‍💻 dev', '👩‍💻 dev'],
  [' \n ', ''],
])('cleans the bio %j', (typed, clean) => expect(cleanBio(typed)).toBe(clean));

it('only says what they are playing if they share it', () => {
  const link = { state: 'connected', showPlaying: true, lastGameId: 'g1', lastExpiresAt: NOW + 1 } as Link;
  const now = (patch: Partial<Link> = {}, hidden: string[] = []) => playingNow({ ...link, ...patch }, new Set(hidden), NOW);
  expect(now()).toBe('g1');
  expect(now({}, ['g2'])).toBe('g1');
  for (const patch of [{ showPlaying: false }, { state: 'paused' }, { lastExpiresAt: NOW }, { lastExpiresAt: null }, { lastGameId: null }] as const) {
    expect(now(patch)).toBeNull();
  }
  expect(now({}, ['g1'])).toBeNull();
});

describe('collection', () => {
  const ids = (d: HistoryData, current: Game | null = null) => collection(d, current, NOW).map((t) => t.game.id);
  const played = data(['a', '2027-01-01T10:00:00Z', 90], ['b', '2027-01-02T10:00:00Z', 60], ['c', '2027-01-03T10:00:00Z', 10]);

  it('puts the current game first, or the last one played', () => {
    expect(ids(played, { id: 'b', name: 'b', hasIcon: false })).toEqual(['b', 'a', 'c']);
    expect(ids(played)).toEqual(['c', 'a', 'b']);
  });
  it('has the time played, if known', () => {
    expect(collection(played, null, NOW).map((t) => t.allTime)).toEqual([10, 90, 60].map((m) => m * 60_000));
    expect(collection(data(), { id: 'new', name: 'New', hasIcon: false }, NOW)[0]!.allTime).toBeNull();
  });
  it('copes with no history', () => {
    expect(ids(data())).toEqual([]);
    expect(ids(data(), { id: 'new', name: 'New', hasIcon: false })).toEqual(['new']);
  });
  it('stops at seven', () =>
    expect(ids(data(...Array.from({ length: 9 }, (_, i) => [`g${i}`, `2027-01-0${i + 1}T10:00:00Z`, 60 - i] as [string, string, number])))).toHaveLength(7));
});
