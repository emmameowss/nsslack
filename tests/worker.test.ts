import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SlackRateLimited, SlackTokenRevoked } from '../src/slack.js';
import { MIN, OURS, world } from './fakes.js';

let w: ReturnType<typeof world>;
beforeEach(() => {
  w = world();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
async function tick(times = 1) {
  for (let i = 0; i < times; i++) {
    await w.worker.tick();
    w.clock.now += MIN;
  }
}
const statusOf = (user = 'U1') => w.statuses.get(`tok-${user}`)?.text;

describe('friend requests', () => {
  const request = (createdAt: number) => w.requests.push({ id: 'r1', nsaId: 'n-U1', createdAt });

  it('accepts a match, then updates on the next tick', async () => {
    w.add('U1', { state: 'waiting', waitingSince: w.clock.now });
    request(w.clock.now);
    w.requests.push({ id: 'r2', nsaId: 'stranger', createdAt: w.clock.now });
    await tick();
    expect(w.nintendo.accept.mock.calls).toEqual([['r1']]);
    expect(w.link()).toMatchObject({ state: 'connected', waitingSince: null });
    w.play('U1', 'Smash');
    await tick();
    expect(statusOf()).toBe('Playing Smash');
  });
  it('ignores a request sent before the code was entered', async () => {
    w.add('U1', { state: 'waiting', waitingSince: w.clock.now });
    request(w.clock.now - 1000);
    await tick();
    expect(w.nintendo.accept).not.toHaveBeenCalled();
  });
  it('allows for times rounded down to a second', async () => {
    w.add('U1', { state: 'waiting', waitingSince: w.clock.now + 900 });
    request(w.clock.now);
    await tick();
    expect(w.link()?.state).toBe('connected');
  });
  it('recovers when accepting worked but the reply was lost', async () => {
    w.add('U1', { state: 'waiting', waitingSince: w.clock.now });
    request(w.clock.now);
    w.nintendo.accept.mockImplementationOnce(async () => {
      w.requests.length = 0;
      w.play('U1', null);
      throw new Error('timeout');
    });
    await tick(2);
    expect(w.link()?.state).toBe('connected');
  });
  it('gives up after 24 hours', async () => {
    w.add('U1', { state: 'waiting', waitingSince: w.clock.now - 24 * 60 * MIN });
    request(w.clock.now);
    await tick();
    expect(w.link()).toMatchObject({ state: 'new', nsaId: null, nickname: null });
  });
  it('still updates games if requests fail', async () => {
    w.add('U1');
    w.play('U1', 'Smash');
    w.add('U2', { state: 'waiting', waitingSince: w.clock.now });
    w.nintendo.listRequests.mockRejectedValue(new Error('down'));
    await tick();
    expect(statusOf()).toBe('Playing Smash');
  });
});

describe('statuses', () => {
  beforeEach(() => {
    w.add('U1');
    w.play('U1', 'Smash');
  });

  it('sets once, renews before expiry, then clears', async () => {
    await tick(6);
    expect(w.slack.setStatus).toHaveBeenCalledTimes(1);
    await tick();
    expect(w.slack.setStatus).toHaveBeenCalledTimes(2);
    w.play('U1', null);
    await tick();
    expect(statusOf()).toBeUndefined();
    const calls = w.slack.getStatus.mock.calls.length;
    await tick(3);
    expect(w.slack.getStatus).toHaveBeenCalledTimes(calls);
  });
  it('recognises text Slack changed', async () => {
    w.play('U1', 'Mario & Luigi');
    await tick();
    w.play('U1', null);
    await tick();
    expect(w.statuses.size).toBe(0);
  });
  it('keeps a manual status and checks every five minutes', async () => {
    await tick();
    w.statuses.set('tok-U1', { text: 'Lunch', emoji: ':pizza:' });
    w.play('U1', 'Zelda');
    w.slack.getStatus.mockClear();
    await tick(5);
    expect(w.slack.getStatus).toHaveBeenCalledTimes(1);
    expect(w.link()?.lastRequested).toBeNull();
    w.statuses.clear();
    await tick();
    expect(statusOf()).toBe('Playing Zelda');
  });
  it('recognises its own status after a restart', async () => {
    await tick();
    w.play('U1', null);
    await w.newWorker().tick();
    expect(statusOf()).toBeUndefined();
  });
  it('retries clearing if Slack fails', async () => {
    await tick();
    w.play('U1', null);
    w.slack.clearStatus.mockRejectedValueOnce(new Error('down'));
    await tick();
    expect(statusOf()).toBe('Playing Smash');
    await tick();
    expect(statusOf()).toBeUndefined();
  });
  it('skips paused people', async () => {
    w.store.updateLink({ teamId: 'T1', userId: 'U1' }, { state: 'paused' });
    await tick();
    expect(w.slack.setStatus).not.toHaveBeenCalled();
  });
});

describe('unfriending', () => {
  beforeEach(async () => {
    w.add('U1');
    w.play('U1', 'Smash');
    await tick();
  });
  it('survives two incomplete lists', async () => {
    for (let i = 0; i < 3; i++) {
      w.friends.clear();
      await tick(2);
      w.play('U1', 'Smash');
      await tick();
    }
    expect(w.link()?.state).toBe('connected');
  });
  it('unlinks after three', async () => {
    w.friends.clear();
    await tick(3);
    expect(w.link()).toMatchObject({ state: 'new', nsaId: null });
    expect(statusOf()).toBeUndefined();
  });
});

describe('problems with one person', () => {
  beforeEach(() => {
    for (const user of ['U1', 'U2']) {
      w.add(user);
      w.play(user, 'Smash');
    }
  });
  it('deletes a revoked link', async () => {
    w.slack.getStatus.mockRejectedValueOnce(new SlackTokenRevoked());
    await tick();
    expect(w.link('U1')).toBeNull();
    expect(w.friends.has('n-U1')).toBe(false);
    expect(statusOf('U2')).toBe(OURS.text);
  });
  it('waits when rate limited', async () => {
    w.slack.getStatus.mockRejectedValueOnce(new SlackRateLimited(150_000));
    await tick(3);
    expect(statusOf('U1')).toBeUndefined();
    expect(statusOf('U2')).toBe(OURS.text);
    await tick();
    expect(statusOf('U1')).toBe(OURS.text);
  });
  it('carries on after any other error, without logging details', async () => {
    w.slack.getStatus.mockRejectedValueOnce(new Error('tok-U1 Smash'));
    await tick();
    expect(statusOf('U2')).toBe(OURS.text);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/tok-U1|Smash/);
  });
});

describe('when Nintendo is down', () => {
  it('backs off 1, 2, 4, 8 then 15 minutes and leaves Slack alone', async () => {
    w.add('U1', { lastRequested: OURS.text, lastText: OURS.text, lastEmoji: OURS.emoji, lastExpiresAt: 1 });
    w.nintendo.listFriends.mockRejectedValue(new Error('down'));
    const tried: number[] = [];
    for (let minute = 0; minute <= 45; minute++) {
      const before = w.nintendo.listFriends.mock.calls.length;
      await tick();
      if (w.nintendo.listFriends.mock.calls.length > before) tried.push(minute);
    }
    expect(tried).toEqual([0, 1, 3, 7, 15, 30, 45]);
    expect(w.slack.getStatus).not.toHaveBeenCalled();
    expect(w.worker.health().lastSuccessAt).toBeNull();
  });
  it('alerts once at ten minutes, and once on recovery', async () => {
    w.nintendo.listFriends.mockRejectedValue(new Error('down'));
    await tick(10);
    expect(w.alert).not.toHaveBeenCalled();
    w.alert.mockRejectedValueOnce(new Error('webhook down'));
    await tick(2);
    expect(w.alert).toHaveBeenCalledTimes(2);
    await tick(3);
    expect(w.alert).toHaveBeenCalledTimes(2);
    w.nintendo.listFriends.mockResolvedValue([]);
    await tick(2);
    expect(w.alert).toHaveBeenCalledTimes(3);
    expect(w.worker.health().lastSuccessAt).not.toBeNull();
  });
});
