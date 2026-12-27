import { describe, expect, it } from 'vitest';
import { mayWrite, planUpdate, statusText } from '../src/status.js';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const smash = { playing: true, game: 'Smash' } as const;
const ours = { text: 'Playing Smash', emoji: ':video_game:' };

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
  const last = (minutes: number) => ({ requested: 'Playing Smash', expiresAt: NOW + minutes * MIN });
  const none = { requested: null, expiresAt: null };
  it.each([
    ['new game', smash, none, { kind: 'set', text: 'Playing Smash' }],
    ['same game', smash, last(6), { kind: 'none' }],
    ['about to expire', smash, last(4), { kind: 'set', text: 'Playing Smash' }],
    ['different game', { playing: true, game: 'Zelda' }, last(6), { kind: 'set', text: 'Playing Zelda' }],
    ['stopped', { playing: false }, last(6), { kind: 'clear' }],
    ['still idle', { playing: false }, none, { kind: 'none' }],
  ] as const)('%s', (_, presence, previous, plan) => expect(planUpdate(presence, previous, NOW)).toEqual(plan));
});

describe('mayWrite', () => {
  it.each([
    [{ text: '', emoji: '' }, null, true],
    [ours, ours, true],
    [{ ...ours, text: 'Lunch' }, ours, false],
    [{ ...ours, emoji: ':pizza:' }, ours, false],
    [{ text: '', emoji: ':pizza:' }, ours, false],
    [ours, null, false],
  ])('%o after %o is %s', (current, last, allowed) => expect(mayWrite(current, last)).toBe(allowed));
});
