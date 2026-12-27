import { describe, expect, it } from 'vitest';
import { isOurs, planUpdate, statusText } from '../src/status.js';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const smash = { playing: true, game: 'Smash' } as const;
const ours = { text: 'Playing Smash', emoji: ':video_game:', expiresAt: NOW };

describe('statusText', () => {
  it('names the game', () => expect(statusText('Mario Kart World')).toBe('Playing Mario Kart World'));
  it('cuts to 100 characters without splitting an emoji', () => {
    expect(statusText('x'.repeat(92))).toHaveLength(100);
    const long = statusText('x'.repeat(200));
    expect(long).toHaveLength(100);
    expect(long.endsWith('…')).toBe(true);
    const emoji = statusText('x'.repeat(90) + '👨‍👩‍👧' + 'x'.repeat(50));
    expect(emoji).toBe(`Playing ${'x'.repeat(90)}…`);
  });
});

describe('planUpdate', () => {
  const last = (minutes: number) => ({ requested: 'Playing Smash', expiresAt: NOW + minutes * MIN, saved: false });
  const none = { requested: null, expiresAt: null, saved: false };
  it.each([
    ['new game', smash, none, { kind: 'set', text: 'Playing Smash' }],
    ['same game', smash, last(6), { kind: 'none' }],
    ['about to expire', smash, last(4), { kind: 'set', text: 'Playing Smash' }],
    ['different game', { playing: true, game: 'Zelda' }, last(6), { kind: 'set', text: 'Playing Zelda' }],
    ['stopped', { playing: false }, last(6), { kind: 'clear' }],
    ['stopped with a status to give back', { playing: false }, { ...none, saved: true }, { kind: 'clear' }],
    ['still idle', { playing: false }, none, { kind: 'none' }],
  ] as const)('%s', (_, presence, previous, plan) => expect(planUpdate(presence, previous, NOW)).toEqual(plan));
});

describe('isOurs', () => {
  const lunch = { text: 'Lunch', emoji: ':pizza:', expiresAt: null };
  it.each([
    ['the last one', { ...ours, expiresAt: null }, ours, true],
    ['another game, after a lost reply', { ...ours, text: 'Playing Zelda' }, null, true],
    ['a manual status', lunch, ours, false],
    ['the same words with their own emoji', { ...ours, emoji: ':pizza:' }, ours, false],
    ['a game they typed themselves', { ...ours, expiresAt: null }, null, false],
  ])('%s', (_, current, last, expected) => expect(isOurs(current, last)).toBe(expected));
});
