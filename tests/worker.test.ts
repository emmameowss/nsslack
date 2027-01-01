import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SlackBadEmoji, SlackRateLimited, SlackTokenRevoked } from '../src/slack.js';
import { LUNCH, MIN, OURS, key, world } from './fakes.js';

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
  it('moves on when one request keeps failing', async () => {
    for (const user of ['U1', 'U2']) w.add(user, { state: 'waiting', waitingSince: w.clock.now });
    w.requests.push({ id: 'r1', nsaId: 'n-U1', createdAt: w.clock.now }, { id: 'r2', nsaId: 'n-U2', createdAt: w.clock.now });
    w.nintendo.accept.mockRejectedValueOnce(new Error('their list is full'));
    await tick();
    expect(w.link('U1')?.state).toBe('waiting');
    expect(w.link('U2')?.state).toBe('connected');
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

describe('quick request checks', () => {
  const wait = (ago = 0) => {
    w.add('U1', { state: 'waiting', waitingSince: w.clock.now - ago });
    w.requests.push({ id: 'r1', nsaId: 'n-U1', createdAt: w.clock.now });
  };

  it('accept a match between ticks', async () => {
    wait();
    expect(await w.worker.checkRequests()).toBe(true);
    expect(w.link()?.state).toBe('connected');
    expect(await w.worker.checkRequests()).toBe(false);
    expect(w.nintendo.listRequests).toHaveBeenCalledTimes(1);
  });
  it('stop after ten minutes, leaving it to the normal tick', async () => {
    wait(11 * MIN);
    expect(await w.worker.checkRequests()).toBe(false);
    expect(w.nintendo.listRequests).not.toHaveBeenCalled();
    await tick();
    expect(w.link()?.state).toBe('connected');
  });
  it('ease off for five minutes after a failure', async () => {
    wait();
    w.nintendo.listRequests.mockRejectedValueOnce(new Error('down'));
    expect(await w.worker.checkRequests()).toBe(false);
    await w.worker.checkRequests();
    expect(w.nintendo.listRequests).toHaveBeenCalledTimes(1);
    w.clock.now += 5 * MIN;
    expect(await w.worker.checkRequests()).toBe(true);
  });
  it('do nothing while Nintendo is down', async () => {
    wait();
    w.nintendo.listFriends.mockRejectedValueOnce(new Error('down'));
    await w.worker.tick();
    await w.worker.checkRequests();
    expect(w.nintendo.listRequests).not.toHaveBeenCalled();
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
  it('overrides their status and puts it back after', async () => {
    const theirs = { ...LUNCH, expiresAt: w.clock.now + 60 * MIN };
    w.statuses.set('tok-U1', theirs);
    await tick();
    expect(statusOf()).toBe('Playing Smash');
    w.play('U1', 'Zelda');
    await tick(8);
    expect(statusOf()).toBe('Playing Zelda');
    w.play('U1', null);
    await w.newWorker().tick();
    expect(w.statuses.get('tok-U1')).toEqual(theirs);
    expect(w.link()).toMatchObject({ lastRequested: null, savedText: null });
  });
  it('keeps an emoji-only status', async () => {
    w.statuses.set('tok-U1', { ...LUNCH, text: '' });
    await tick();
    w.play('U1', null);
    await tick();
    expect(w.statuses.get('tok-U1')).toEqual({ ...LUNCH, text: '' });
  });
  it('does not put back a status that ran out', async () => {
    w.statuses.set('tok-U1', { ...LUNCH, expiresAt: w.clock.now + MIN / 2 });
    await tick();
    w.play('U1', null);
    await tick();
    expect(w.statuses.size).toBe(0);
  });
  it('overrides a status set mid-game, and puts the newest back', async () => {
    w.statuses.set('tok-U1', LUNCH);
    await tick();
    w.statuses.set('tok-U1', { ...LUNCH, text: 'Dinner' });
    await tick(6);
    expect(statusOf()).toBe('Playing Smash');
    w.play('U1', null);
    await tick();
    expect(statusOf()).toBe('Dinner');
  });
  it('leaves a status set just before the game closed', async () => {
    w.statuses.set('tok-U1', LUNCH);
    await tick();
    w.statuses.set('tok-U1', { ...LUNCH, text: 'Dinner' });
    w.play('U1', null);
    await tick();
    expect(statusOf()).toBe('Dinner');
  });
  it('does not save its own status when a reply is lost', async () => {
    w.statuses.set('tok-U1', LUNCH);
    w.slack.setStatus.mockImplementationOnce(async (token) => {
      w.statuses.set(token, OURS);
      throw new Error('timeout');
    });
    await tick();
    w.play('U1', null);
    await tick();
    expect(statusOf()).toBe('Lunch');
  });
  it('forgets an old status between games', async () => {
    w.statuses.set('tok-U1', LUNCH);
    await tick();
    w.play('U1', null);
    await tick();
    w.statuses.clear();
    w.play('U1', 'Zelda');
    await tick();
    w.play('U1', null);
    await tick();
    expect(w.statuses.size).toBe(0);
  });
  it('clears itself ten minutes into an outage, even with nothing to give back', async () => {
    await tick();
    w.nintendo.listFriends.mockRejectedValue(new Error('down'));
    await tick(9);
    expect(statusOf()).toBe('Playing Smash');
    w.slack.clearStatus.mockRejectedValueOnce(new Error('slack too'));
    await tick(2);
    expect(w.statuses.size).toBe(0);
    w.nintendo.listFriends.mockImplementation(async () => [...w.friends].map(([nsaId, presence]) => ({ nsaId, presence })));
    await tick(16);
    expect(statusOf()).toBe('Playing Smash');
  });
  it('clears a first status whose reply was lost, if the game then stops', async () => {
    w.slack.setStatus.mockImplementationOnce(async (token) => {
      w.statuses.set(token, OURS);
      throw new Error('timeout');
    });
    await tick();
    w.play('U1', null);
    await w.newWorker().tick();
    expect(w.statuses.size).toBe(0);
    expect(w.link()?.lastText).toBeNull();
  });
  it('gives it back ten minutes into an outage', async () => {
    w.statuses.set('tok-U1', LUNCH);
    await tick();
    w.nintendo.listFriends.mockRejectedValue(new Error('down'));
    await tick(9);
    expect(statusOf()).toBe('Playing Smash');
    await tick();
    expect(statusOf()).toBe('Lunch');
  });
  it('finishes putting it back after a failed pause', async () => {
    w.statuses.set('tok-U1', LUNCH);
    await tick();
    w.slack.getStatus.mockRejectedValueOnce(new Error('down'));
    await w.links.pause({ teamId: 'T1', userId: 'U1' });
    await tick();
    expect(statusOf()).toBe('Lunch');
    expect(w.link()?.state).toBe('paused');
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

describe('games and emojis', () => {
  const U1 = { teamId: 'T1', userId: 'U1' };
  beforeEach(() => {
    w.add('U1');
    w.play('U1', 'Smash');
  });

  it('remembers each game once, but not while paused', async () => {
    w.add('U2', { state: 'paused' });
    w.play('U2', 'Secret');
    await tick(2);
    expect(w.store.listGames()).toEqual([{ id: 'g-Smash', name: 'Smash', hasIcon: false }]);
  });
  it('uses their emoji for that game only, and still gives their status back', async () => {
    w.statuses.set('tok-U1', LUNCH);
    w.store.setEmoji(U1, 'g-Smash', ':mushroom:');
    await tick(8);
    expect(w.statuses.get('tok-U1')).toMatchObject({ text: 'Playing Smash', emoji: ':mushroom:' });
    w.play('U1', 'Zelda');
    await tick();
    expect(w.statuses.get('tok-U1')?.emoji).toBe(':video_game:');
    w.play('U1', null);
    await tick();
    expect(w.statuses.get('tok-U1')).toEqual(LUNCH);
  });
  it("saves the emoji's picture, asking again if Slack left it out", async () => {
    w.store.setEmoji(U1, 'g-Smash', ':mushroom:');
    const emojiUrl = 'https://emoji.slack-edge.com/T1/mushroom/a.png';
    w.slack.getStatus.mockResolvedValueOnce({ text: '', emoji: '', expiresAt: null })
      .mockResolvedValueOnce({ text: 'Playing Smash', emoji: ':mushroom:', expiresAt: 1, emojiUrl });
    await tick();
    expect(w.link()?.lastEmojiUrl).toBe(emojiUrl);
    w.play('U1', null);
    await tick();
    expect(w.link()?.lastEmojiUrl).toBeNull();
  });
  it('still saves the status if that fails', async () => {
    w.store.setEmoji(U1, 'g-Smash', ':mushroom:');
    w.slack.getStatus.mockResolvedValueOnce({ text: '', emoji: '', expiresAt: null }).mockRejectedValueOnce(new Error('down'));
    await tick();
    expect(w.link()).toMatchObject({ lastRequested: 'Playing Smash', lastEmojiUrl: null });
  });
  it('uses their default emoji, then the controller if Slack has neither', async () => {
    w.store.updateLink(U1, { defaultEmoji: ':fire:' });
    await tick();
    expect(w.statuses.get('tok-U1')?.emoji).toBe(':fire:');
    w.store.setEmoji(U1, 'g-Smash', ':nope:');
    w.slack.setStatus.mockRejectedValueOnce(new SlackBadEmoji('x'));
    await tick();
    expect(w.statuses.get('tok-U1')?.emoji).toBe(':fire:');
    expect(w.link()?.defaultEmojiRejected).toBe(false);
    w.play('U1', 'Zelda');
    w.slack.setStatus.mockRejectedValueOnce(new SlackBadEmoji('x'));
    await tick();
    expect(w.statuses.get('tok-U1')?.emoji).toBe(':video_game:');
    expect(w.link()?.defaultEmojiRejected).toBe(true);
  });
  it('changes the wording mid-game, and still gives their status back', async () => {
    w.statuses.set('tok-U1', LUNCH);
    await tick();
    w.store.updateLink(U1, { wording: 'losing at {game}' });
    await tick();
    expect(statusOf()).toBe('losing at Smash');
    w.play('U1', null);
    await tick();
    expect(w.statuses.get('tok-U1')).toEqual(LUNCH);
  });
  it('knows its own wording when replies get lost', async () => {
    w.statuses.set('tok-U1', LUNCH);
    w.store.updateLink(U1, { wording: '{game}!' });
    await tick();
    w.play('U1', 'Zelda');
    w.slack.setStatus.mockImplementationOnce(async (token, text, emoji) => {
      w.statuses.set(token, { text, emoji, expiresAt: null });
      throw new Error('timeout');
    });
    await tick();
    // This one never arrives.
    w.play('U1', 'Kirby');
    w.slack.setStatus.mockRejectedValueOnce(new Error('timeout'));
    await tick();
    expect(statusOf()).toBe('Zelda!');
    w.play('U1', null);
    await tick();
    expect(w.statuses.get('tok-U1')).toEqual(LUNCH);
  });
  it('treats a hidden game like not playing', async () => {
    w.statuses.set('tok-U1', LUNCH);
    await tick();
    w.store.setHidden(U1, 'g-Smash', true);
    await tick();
    expect(w.statuses.get('tok-U1')).toEqual(LUNCH);
    w.store.setHidden(U1, 'g-Smash', false);
    await tick();
    expect(statusOf()).toBe('Playing Smash');
  });
  it('tracks the game being played and keeps their name up to date', async () => {
    w.slack.getStatus.mockResolvedValue({ text: '', emoji: '', expiresAt: null, name: 'Robin', avatarUrl: 'https://a' });
    await tick();
    expect(w.link()).toMatchObject({ lastGameId: 'g-Smash', slackName: 'Robin', slackAvatarUrl: 'https://a' });
    w.play('U1', null);
    await tick();
    expect(w.link()).toMatchObject({ lastGameId: null, slackName: 'Robin' });
  });
  it('keeps the live name and art per person when editions share an ID', async () => {
    w.add('U2');
    const acnh = { playing: true, gameId: 'g1' } as const;
    w.friends.set('n-U1', { ...acnh, game: 'Animal Crossing', iconUrl: 'https://x.nintendo.net/1' });
    w.friends.set('n-U2', { ...acnh, game: 'Animal Crossing Switch 2 Edition', iconUrl: 'https://x.nintendo.net/2' });
    await tick();
    expect(w.link('U1')).toMatchObject({ lastGameName: 'Animal Crossing', lastGameIconUrl: 'https://x.nintendo.net/1' });
    expect(w.link('U2')).toMatchObject({ lastGameName: 'Animal Crossing Switch 2 Edition', lastGameIconUrl: 'https://x.nintendo.net/2' });
    w.play('U2', null);
    await tick();
    expect(w.link('U2')).toMatchObject({ lastGameName: null, lastGameIconUrl: null });
  });
  it('switches emoji mid-game', async () => {
    await tick();
    w.store.setEmoji(U1, 'g-Smash', ':mushroom:');
    await tick();
    expect(w.statuses.get('tok-U1')?.emoji).toBe(':mushroom:');
  });
  it("falls back if Slack doesn't have it, and says so", async () => {
    w.store.setEmoji(U1, 'g-Smash', ':nope:');
    w.slack.setStatus.mockRejectedValueOnce(new SlackBadEmoji());
    await tick(3);
    expect(w.statuses.get('tok-U1')?.emoji).toBe(':video_game:');
    expect(w.slack.setStatus).toHaveBeenCalledTimes(2);
    expect(w.store.getEmojis(U1).get('g-Smash')).toEqual({ emoji: ':nope:', rejected: true });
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
  it('puts their status back before unlinking, retrying if Slack fails', async () => {
    w.store.updateLink({ teamId: 'T1', userId: 'U1' }, { savedText: 'Lunch', savedEmoji: ':pizza:' });
    w.friends.clear();
    await tick(2);
    w.slack.getStatus.mockRejectedValueOnce(new Error('down'));
    await tick(2);
    expect(statusOf()).toBe('Lunch');
    expect(w.link()?.state).toBe('new');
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
  it('stops for everyone when rate limited', async () => {
    w.slack.getStatus.mockRejectedValueOnce(new SlackRateLimited(150_000));
    await tick(3);
    expect(w.slack.getStatus).toHaveBeenCalledTimes(1);
    await tick();
    expect(statusOf('U1')).toBe(OURS.text);
    expect(statusOf('U2')).toBe(OURS.text);
  });
  it('keeps a new sign-in made while the old token failed', async () => {
    w.slack.getStatus.mockImplementationOnce(async () => {
      w.store.saveSignIn({ teamId: 'T1', userId: 'U1' }, 'tok-new');
      throw new SlackTokenRevoked();
    });
    await tick();
    expect(w.link('U1')).toMatchObject({ state: 'connected', slackToken: 'tok-new' });
  });
  it('gives up for the minute after three timeouts', async () => {
    for (const user of ['U3', 'U4', 'U5']) {
      w.add(user);
      w.play(user, 'Smash');
    }
    w.slack.getStatus.mockRejectedValue(new DOMException('', 'TimeoutError'));
    await tick();
    expect(w.slack.getStatus).toHaveBeenCalledTimes(3);
  });
  it('carries on after any other error, without logging details', async () => {
    w.slack.getStatus.mockRejectedValueOnce(new Error('tok-U1 Smash'));
    await tick();
    expect(statusOf('U2')).toBe(OURS.text);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/tok-U1|Smash/);
  });
});

describe('slow checks', () => {
  it('do not block buttons, and respect what changed meanwhile', async () => {
    w.add('U1');
    w.play('U1', 'Smash');
    let finish = () => {};
    w.nintendo.listFriends.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve([{ nsaId: 'n-U1', presence: { playing: true, game: 'Smash', gameId: 'g-Smash', iconUrl: null } }]);
    }));
    const ticking = w.worker.tick();
    await w.links.pause({ teamId: 'T1', userId: 'U1' });
    expect(w.link()?.state).toBe('paused');
    finish();
    await ticking;
    expect(w.slack.setStatus).not.toHaveBeenCalled();
  });
});

describe('when Nintendo is down', () => {
  it('logs and alerts a safe reason', async () => {
    w.nintendo.listFriends.mockRejectedValue(Object.assign(new Error('secret'), { status: 9427 }));
    await tick(11);
    expect(w.alert.mock.calls[0]![0]).toContain('9427');
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain('9427');
    expect(logged).not.toContain('secret');
  });
  it('backs off 1, 2, 4, 8 then 15 minutes, only touching Slack to end the status', async () => {
    w.add('U1', { lastRequested: OURS.text, lastText: OURS.text, lastEmoji: OURS.emoji, lastExpiresAt: w.clock.now + 10 * MIN });
    w.nintendo.listFriends.mockRejectedValue(new Error('down'));
    const tried: number[] = [];
    for (let minute = 0; minute <= 45; minute++) {
      const before = w.nintendo.listFriends.mock.calls.length;
      await tick();
      if (w.nintendo.listFriends.mock.calls.length > before) tried.push(minute);
    }
    expect(tried).toEqual([0, 1, 3, 7, 15, 30, 45]);
    expect(w.slack.getStatus).toHaveBeenCalledTimes(1);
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

describe('history', () => {
  const sessions = (user = 'U1') => w.store.getHistory(key(user), 'owner').sessions;
  beforeEach(() => w.add('U1'));

  it('records a session from start to end', async () => {
    const T = w.clock.now;
    w.play('U1', null);
    await tick();
    w.play('U1', 'Smash');
    await tick(3);
    w.play('U1', null);
    await tick();
    expect(sessions()).toMatchObject([{ gameId: 'g-Smash', startedAt: T + MIN, endedAt: T + 3 * MIN, approximate: false }]);
  });
  it('keeps recording when Slack is down or rate limited', async () => {
    const T = w.clock.now;
    w.play('U1', 'Smash');
    w.slack.getStatus.mockRejectedValueOnce(new Error('down')).mockRejectedValue(new SlackRateLimited(60 * MIN));
    await tick(4);
    expect(sessions()).toMatchObject([{ lastSeenAt: T + 3 * MIN }]);
  });
  it('saves the total from Nintendo', async () => {
    w.friends.set('n-U1', { playing: true, game: 'Smash', gameId: 'g-Smash', iconUrl: null, totalMinutes: 90, firstPlayedAt: 1000 });
    await tick();
    expect(w.store.getHistory(key('U1'), 'owner').totals.get('g-Smash')).toEqual({ minutes: 90, firstPlayedAt: 1000 });
  });
  it('records nothing for hidden games, and ends one hidden mid-game', async () => {
    w.play('U1', null);
    await tick();
    w.play('U1', 'Smash');
    await tick(2);
    w.store.setHidden(key('U1'), 'g-Smash', true);
    await tick(2);
    expect(sessions()).toMatchObject([{ lastSeenAt: w.clock.now - 3 * MIN, final: true, approximate: false }]);
    w.store.setHidden(key('U1'), 'g-Smash', false);
    await tick();
    expect(sessions()).toMatchObject([{}, { approximate: true, endedAt: null }]);
  });
  it('marks a session approximate if an outage hid its end', async () => {
    w.play('U1', null);
    await tick();
    w.play('U1', 'Smash');
    await tick();
    w.clock.now += 5 * 60 * MIN;
    w.play('U1', 'Zelda');
    w.store.setHidden(key('U1'), 'g-Zelda', true);
    await tick();
    expect(sessions()).toMatchObject([{ gameId: 'g-Smash', approximate: true, final: true }]);
  });
  it('carries on after a quick restart', async () => {
    w.play('U1', 'Smash');
    await tick(2);
    w.worker = w.newWorker();
    await tick();
    expect(sessions()).toMatchObject([{ lastSeenAt: w.clock.now - MIN, endedAt: null }]);
    expect(sessions()).toHaveLength(1);
  });
  it('treats a missing friend as a gap, then ends it when unlinked', async () => {
    w.play('U1', null);
    await tick();
    w.play('U1', 'Smash');
    await tick();
    w.friends.delete('n-U1');
    await tick(2);
    expect(sessions()).toMatchObject([{ endedAt: null }]);
    await tick();
    expect(sessions()).toMatchObject([{ final: true, approximate: true }]);
  });
  it('does not let one failure stop the others', async () => {
    w.add('U2');
    for (const user of ['U1', 'U2']) w.play(user, 'Smash');
    vi.spyOn(w.store, 'latestSession').mockImplementationOnce(() => {
      throw new Error('disk');
    });
    await tick();
    expect([sessions('U1').length, sessions('U2').length]).toEqual([0, 1]);
  });
  it('refreshes the name of someone sharing only their history', async () => {
    w.store.updateLink(key('U1'), { showHistory: true });
    w.slack.getStatus.mockResolvedValue({ text: '', emoji: '', expiresAt: null, name: 'Robin' });
    w.play('U1', 'Smash');
    await tick();
    expect(w.link()).toMatchObject({ slackName: 'Robin' });
  });
});

describe('health for admins', () => {
  it('reports Nintendo failing and when it tries again', async () => {
    w.nintendo.listFriends.mockRejectedValueOnce(Object.assign(new Error('secret'), { status: 503 }));
    const start = w.clock.now;
    await w.worker.tick();
    expect(w.worker.health()).toMatchObject({ nintendoError: 'Error 503', retryAt: start + MIN });
    w.clock.now += MIN;
    await w.worker.tick();
    expect(w.worker.health()).toMatchObject({ nintendoError: null, retryAt: null, lastSuccessAt: w.clock.now });
  });
  it('counts failed updates, and notes when a status changes', async () => {
    w.add('U1');
    w.play('U1', 'Smash');
    w.slack.setStatus.mockRejectedValueOnce(new Error('down'));
    await tick();
    expect(w.worker.health().failedUpdates).toBe(1);
    expect(w.link()?.lastStatusAt).toBeNull();
    const at = w.clock.now;
    await tick(2);
    expect(w.worker.health().failedUpdates).toBe(0);
    expect(w.link()?.lastStatusAt).toBe(at);
    w.play('U1', null);
    const ended = w.clock.now;
    await tick();
    expect(w.link()?.lastStatusAt).toBe(ended);
  });
  it('says while Slack is limiting us', async () => {
    w.add('U1');
    w.play('U1', 'Smash');
    w.slack.getStatus.mockRejectedValueOnce(new SlackRateLimited(5 * MIN));
    const until = w.clock.now + 5 * MIN;
    await tick();
    expect(w.worker.health().slackPausedUntil).toBe(until);
    w.clock.now = until;
    expect(w.worker.health().slackPausedUntil).toBeNull();
  });
});

describe('missing names', () => {
  const named = { text: '', emoji: '', expiresAt: null, name: 'Robin', avatarUrl: 'https://a' };
  const names = () => w.store.listLinks().filter((link) => link.slackName).length;

  it('fills in a few each tick, whatever their state, and only once', async () => {
    w.slack.getStatus.mockResolvedValue(named);
    for (let i = 1; i <= 7; i++) {
      w.add(`U${i}`, { state: i % 2 ? 'paused' : 'new' });
      w.play(`U${i}`, null);
    }
    await tick();
    expect(names()).toBe(5);
    await tick();
    expect(names()).toBe(7);
    expect(w.link()).toMatchObject({ slackName: 'Robin', slackAvatarUrl: 'https://a' });
    await tick(3);
    expect(w.slack.getStatus).toHaveBeenCalledTimes(7);
    expect(w.slack.setStatus).not.toHaveBeenCalled();
  });
  it('waits an hour after a problem, without calling it a failed update', async () => {
    w.add('U1', { state: 'new' });
    w.slack.getStatus.mockRejectedValueOnce(new Error('down')).mockResolvedValue(named);
    await tick();
    expect(w.worker.health().failedUpdates).toBe(0);
    await tick(59);
    expect(w.slack.getStatus).toHaveBeenCalledTimes(1);
    await tick();
    expect(w.link()?.slackName).toBe('Robin');
  });
  it('stops when Slack limits us', async () => {
    for (const user of ['U1', 'U2', 'U3']) w.add(user, { state: 'new' });
    w.slack.getStatus.mockRejectedValueOnce(new SlackRateLimited(5 * MIN));
    await tick();
    expect(w.slack.getStatus).toHaveBeenCalledTimes(1);
  });
  it('deletes someone who removed the app', async () => {
    w.add('U1', { state: 'paused' });
    w.play('U1', null);
    w.slack.getStatus.mockRejectedValueOnce(new SlackTokenRevoked('x'));
    await tick();
    expect(w.link()).toBeNull();
    expect(w.nintendo.removeFriend).toHaveBeenCalledWith('n-U1');
  });
});
