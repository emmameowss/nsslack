import { beforeEach, describe, expect, it } from 'vitest';
import { LUNCH, MIN, OURS, key, world } from './fakes.js';

const CODE = 'SW-1111-2222-3333';
const U1 = key('U1');
const mine = { lastRequested: OURS.text, lastText: OURS.text, lastEmoji: OURS.emoji, lastExpiresAt: 1 };
let w: ReturnType<typeof world>;
beforeEach(() => {
  w = world();
  w.store.saveSignIn(U1, 'tok-U1');
});

describe('lookup and confirm', () => {
  it('rejects bad and unknown codes', async () => {
    expect(await w.links.lookup(U1, '123')).toEqual({ ok: false, reason: 'invalid' });
    expect(w.nintendo.lookupCode).not.toHaveBeenCalled();
    w.nintendo.lookupCode.mockResolvedValue(null);
    expect(await w.links.lookup(U1, CODE)).toEqual({ ok: false, reason: 'not_found' });
  });
  it('waits for a request after confirming', async () => {
    expect(await w.links.lookup(U1, CODE)).toEqual({ ok: true, user: { nsaId: 'n-U1', nickname: 'Robin' } });
    expect(w.nintendo.lookupCode).toHaveBeenCalledWith('1111-2222-3333');
    expect(w.link()?.state).toBe('new');
    expect(await w.links.confirm(U1)).toBe('ok');
    expect(w.link()).toMatchObject({ state: 'waiting', nsaId: 'n-U1', nickname: 'Robin', codeLast4: '3333', waitingSince: w.clock.now });
  });
  it('copes with a double click', async () => {
    await w.links.lookup(U1, CODE);
    expect(await Promise.all([w.links.confirm(U1), w.links.confirm(U1)])).toEqual(['ok', 'ok']);
  });
  it('lets only one of two people confirm the same account', async () => {
    w.store.saveSignIn(key('U2'), 'tok-U2');
    await w.links.lookup(U1, CODE);
    await w.links.lookup(key('U2'), CODE);
    expect((await Promise.all([w.links.confirm(U1), w.links.confirm(key('U2'))])).sort()).toEqual(['claimed', 'ok']);
  });
  it('forgets a lookup after ten minutes', async () => {
    expect(await w.links.confirm(U1)).toBe('expired');
    await w.links.lookup(U1, CODE);
    w.clock.now += 10 * MIN + 1;
    expect(await w.links.confirm(U1)).toBe('expired');
  });
  it('refuses an account someone else has', async () => {
    await w.links.lookup(U1, CODE);
    w.add('U2', { nsaId: 'n-U1' });
    expect(await w.links.confirm(U1)).toBe('claimed');
    expect(await w.links.lookup(U1, CODE)).toEqual({ ok: false, reason: 'claimed' });
  });
  it('takes over a claim that expired', async () => {
    w.add('U2', { nsaId: 'n-U1', state: 'waiting', waitingSince: w.clock.now - 24 * 60 * MIN });
    expect((await w.links.lookup(U1, CODE)).ok).toBe(true);
    expect(await w.links.confirm(U1)).toBe('ok');
    expect(w.link('U2')).toMatchObject({ state: 'new', nsaId: null });
  });
  it('unfriends an existing friend so they must ask again', async () => {
    w.friends.set('n-U1', { playing: true, game: 'Smash', gameId: 'g-Smash', iconUrl: null });
    await w.links.lookup(U1, CODE);
    await w.links.confirm(U1);
    expect(w.nintendo.removeFriend).toHaveBeenCalledWith('n-U1');
  });
  it('stays unlinked if that fails', async () => {
    w.friends.set('n-U1', { playing: false });
    w.nintendo.removeFriend.mockRejectedValue(new Error('down'));
    await w.links.lookup(U1, CODE);
    await expect(w.links.confirm(U1)).rejects.toThrow('down');
    expect(w.link()?.state).toBe('new');
  });
});

describe('cancel, pause and resume', () => {
  it('cancels only while waiting', async () => {
    w.add('U1');
    await w.links.cancel(U1);
    expect(w.link()?.state).toBe('connected');
    w.add('U1', { state: 'waiting', waitingSince: 1 });
    await w.links.cancel(U1);
    expect(w.link()).toMatchObject({ state: 'new', nsaId: null, nickname: null, waitingSince: null });
  });
  it('clears our status on pause', async () => {
    w.add('U1', mine);
    w.statuses.set('tok-U1', OURS);
    await w.links.pause(U1);
    expect(w.statuses.has('tok-U1')).toBe(false);
    expect(w.link()).toMatchObject({ state: 'paused', lastRequested: null, lastText: null });
    await w.links.resume(U1);
    expect(w.link()?.state).toBe('connected');
  });
  it('puts their old status back on pause', async () => {
    w.add('U1', { ...mine, savedText: 'Lunch', savedEmoji: ':pizza:' });
    w.statuses.set('tok-U1', OURS);
    await w.links.pause(U1);
    expect(w.statuses.get('tok-U1')).toEqual(LUNCH);
    expect(w.link()?.savedText).toBeNull();
  });
  it('pauses even if Slack is down, and keeps what to put back', async () => {
    w.add('U1', { ...mine, savedText: 'Lunch', savedEmoji: ':pizza:' });
    w.slack.getStatus.mockRejectedValue(new Error('down'));
    await w.links.pause(U1);
    expect(w.link()).toMatchObject({ state: 'paused', savedText: 'Lunch' });
  });
  it('ends the session on pause, even if Slack is down', async () => {
    w.add('U1', { state: 'connected', lastText: 'Playing Smash' });
    w.store.saveGame({ id: 'g1', name: 'Smash', iconUrl: null }, w.clock.now);
    w.store.startSession(U1, { gameId: 'g1', startedAt: w.clock.now, lastSeenAt: w.clock.now, approximate: false });
    w.slack.getStatus.mockRejectedValue(new Error('down'));
    await w.links.pause(U1);
    expect(w.store.latestSession(U1)).toMatchObject({ endedAt: w.clock.now, final: true, approximate: false });
  });
  it('marks the session approximate when pausing in an outage', async () => {
    w.add('U1');
    w.store.startSession(U1, { gameId: 'g1', startedAt: w.clock.now, lastSeenAt: w.clock.now, approximate: false });
    w.clock.now += 10 * MIN;
    await w.links.pause(U1);
    expect(w.store.latestSession(U1)).toMatchObject({ endedAt: w.clock.now - 10 * MIN, approximate: true });
  });
});

describe('disconnect', () => {
  it('clears, revokes, unfriends, then deletes', async () => {
    w.add('U1', mine);
    w.statuses.set('tok-U1', OURS);
    await w.links.disconnect(U1);
    const order = [w.slack.clearStatus, w.slack.revoke, w.nintendo.removeFriend].map((f) => f.mock.invocationCallOrder[0]!);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(w.nintendo.removeFriend).toHaveBeenCalledWith('n-U1');
    expect(w.link()).toBeNull();
  });
  it('tries twice to clear the status, and says how it went', async () => {
    w.add('U1', mine);
    w.statuses.set('tok-U1', OURS);
    w.slack.getStatus.mockRejectedValueOnce(new Error('down'));
    expect(await w.links.disconnect(U1)).toBe(true);
    expect(w.statuses.size).toBe(0);
  });
  it('deletes even if everything else fails', async () => {
    w.add('U1', mine);
    for (const f of [w.slack.getStatus, w.slack.revoke, w.nintendo.removeFriend]) f.mockRejectedValue(new Error('down'));
    expect(await w.links.disconnect(U1)).toBe(false);
    expect(w.link()).toBeNull();
  });
});
