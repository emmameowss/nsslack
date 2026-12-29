import { describe, expect, it } from 'vitest';
import { planSession } from '../src/sessions.js';
import type { PlaySession, Presence } from '../src/types.js';

const T = 1_800_000_000_000;
const m = (minutes: number) => T + minutes * 60_000;
const on = (gameId: string, changedAt?: number): Presence => ({ playing: true, game: gameId, gameId, iconUrl: null, ...(changedAt && { changedAt }) });
const off = (times: { changedAt?: number; loggedOutAt?: number } = {}): Presence => ({ playing: false, ...times });
const session = (patch: Partial<PlaySession> = {}): PlaySession =>
  ({ id: 1, gameId: 'a', startedAt: m(0), lastSeenAt: m(10), endedAt: null, approximate: false, final: false, ...patch });
const start = (gameId: string, at: number, approximate = false) => ({ gameId, startedAt: at, lastSeenAt: expect.any(Number), approximate });
const ended = session({ endedAt: m(10) });

describe('planSession', () => {
  it.each([
    ['continues', session(), on('a'), 11, 10, { update: { lastSeenAt: m(11) } }],
    ['joins a short outage', session(), on('a'), 40, 10, { update: { lastSeenAt: m(40), approximate: true } }],
    ['splits a long outage', session(), on('a'), 41, 10, { update: { endedAt: m(10), approximate: true }, start: start('a', m(41), true) }],
    ['stops when last seen', session(), off(), 11, 10, { update: { endedAt: m(10) } }],
    ['stops at logout', session(), off({ loggedOutAt: m(10.5), changedAt: m(10.7) }), 11, 10, { update: { endedAt: m(10.5) } }],
    ['ignores an old logout', session(), off({ loggedOutAt: m(4) }), 11, 10, { update: { endedAt: m(10) } }],
    ['ignores a future time', session(), off({ changedAt: m(12) }), 11, 10, { update: { endedAt: m(10) } }],
    ['stops during an outage', session(), off(), 20, 10, { update: { endedAt: m(10), approximate: true } }],
    ['switches', session(), on('b', m(10.5)), 11, 10, { update: { endedAt: m(10.5) }, start: start('b', m(10.5)) }],
    ['switches during an outage', session(), on('b', m(15)), 20, 10, { update: { endedAt: m(10), approximate: true }, start: start('b', m(20), true) }],
    ['rejoins after 3 minutes', ended, on('a'), 13, 12, { update: { lastSeenAt: m(13), endedAt: null } }],
    ['starts again after 4', ended, on('a'), 14, 13, { start: start('a', m(14)) }],
    ['never rejoins a final one', session({ endedAt: m(10), final: true }), on('a'), 11, 10, { start: start('a', m(11), true) }],
    ['starts at the change', null, on('a', m(10.5)), 11, 10, { start: start('a', m(10.5)) }],
    ['ignores a change before the last check', null, on('a', m(3)), 11, 10, { start: start('a', m(11)) }],
    ['is approximate on the first check', null, on('a', m(10.5)), 11, null, { start: start('a', m(11), true) }],
    ['does nothing when idle', ended, off(), 11, 10, {}],
    ['never goes back in time', session(), on('a'), 9, 8, { update: { lastSeenAt: m(10) } }],
  ] as const)('%s', (_, latest, presence, at, previousAt, expected) =>
    expect(planSession(latest, presence, m(at), previousAt === null ? null : m(previousAt))).toEqual(expected));
});
