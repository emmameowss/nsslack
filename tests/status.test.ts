import { describe, expect, it } from 'vitest';
import { cleanWording, EMOJI, isOurs, normalizeEmoji, planUpdate, statusText } from '../src/status.js';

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
  const last = (minutes: number) => ({ requested: 'Playing Smash', emoji: EMOJI, expiresAt: NOW + minutes * MIN, saved: false });
  const none = { requested: null, emoji: null, expiresAt: null, saved: false };
  it.each([
    ['new game', smash, none, { kind: 'set', text: 'Playing Smash' }],
    ['same game', smash, last(6), { kind: 'none' }],
    ['about to expire', smash, last(4), { kind: 'set', text: 'Playing Smash' }],
    ['different game', { playing: true, game: 'Zelda' }, last(6), { kind: 'set', text: 'Playing Zelda' }],
    ['stopped', { playing: false }, last(6), { kind: 'clear' }],
    ['stopped with a status to give back', { playing: false }, { ...none, saved: true }, { kind: 'clear' }],
    ['still idle', { playing: false }, none, { kind: 'none' }],
  ] as const)('%s', (_, presence, previous, plan) => expect(planUpdate(presence, EMOJI, previous, NOW)).toEqual(plan));
  it('updates when the emoji changes mid-game', () => {
    expect(planUpdate(smash, ':mushroom:', last(6), NOW)).toEqual({ kind: 'set', text: 'Playing Smash' });
    expect(planUpdate(smash, EMOJI, { ...last(6), emoji: null }, NOW)).toEqual({ kind: 'none' });
  });
});

describe('isOurs', () => {
  const lunch = { text: 'Lunch', emoji: ':pizza:', expiresAt: null };
  it.each([
    ['the last one', { ...ours, expiresAt: null }, ours, true],
    ['another game, after a lost reply', { ...ours, text: 'Playing Zelda' }, null, true],
    ['a manual status', lunch, ours, false],
    ['the same words with their own emoji', { ...ours, emoji: ':pizza:' }, ours, false],
    ['a game status without an expiry', { ...ours, expiresAt: null }, null, true],
    ['their custom emoji', { ...ours, emoji: ':mushroom:' }, { ...ours, emoji: ':mushroom:' }, true],
    ['their custom emoji, after a lost reply', { ...ours, emoji: ':smash:' }, null, true],
  ])('%s', (_, current, last, expected) => expect(isOurs(current, last, [':smash:'])).toBe(expected));
});

describe('custom wording', () => {
  it('puts the game in, shortening only its name', () => {
    expect(statusText('Smash $& Co', 'losing at {game} again')).toBe('losing at Smash $& Co again');
    const long = statusText('x'.repeat(200), 'losing at {game} again');
    expect(long).toHaveLength(100);
    expect(long).toMatch(/^losing at x+… again$/);
  });
  it.each([
    ['  losing   at {Game} ', 'losing at {game}'],
    ['{game}', '{game}'],
    ['', null],
    ['Playing {game}', null],
    ['gaming', undefined],
    ['{game} {game}', undefined],
    [`${'x'.repeat(60)}{game}`, undefined],
  ])('%s becomes %s', (input, expected) => expect(cleanWording(input)).toBe(expected));
  it.each([
    ['after a lost reply', 'losing at R&amp;D:tm:', ':video_game:', true],
    ['their own words', 'losing at life', ':video_game:', false],
    ['their own emoji', 'losing at R&amp;D:tm:', ':pizza:', false],
  ])('recognises it: %s', (_, text, emoji, expected) =>
    expect(isOurs({ text, emoji, expiresAt: null }, null, [], 'losing at R&D™')).toBe(expected));
});

describe('normalizeEmoji', () => {
  it.each([
    [':mushroom:', ':mushroom:'],
    [' Mushroom ', ':mushroom:'],
    [':+1::skin-tone-3:', ':+1::skin-tone-3:'],
    [':きのこ:', ':きのこ:'],
    ['🍄', null],
    [':two words:', null],
    ['::', null],
    ['a'.repeat(200), null],
  ])('%s becomes %s', (input, expected) => expect(normalizeEmoji(input)).toBe(expected));
});
