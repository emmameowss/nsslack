import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCipher } from '../src/crypto.js';
import { createNintendoApi, normalizeFriendCode, toMs, toPresence, type CoralFactory } from '../src/nintendo.js';
import { openStore } from '../src/store.js';
import type { Store } from '../src/types.js';

describe('normalizeFriendCode', () => {
  it.each(['SW-1234-5678-9012', 'sw 1234 5678 9012', '123456789012', ' 1234–5678–9012 '])('accepts %s', (input) =>
    expect(normalizeFriendCode(input)).toBe('1234-5678-9012'));
  it.each(['12345678901', '1234567890123', 'abcd-efgh-ijkl', '1234-5678-9012 hi', ''])('rejects %s', (input) =>
    expect(normalizeFriendCode(input)).toBeNull());
});

describe('toPresence', () => {
  it.each([
    ['ONLINE', { name: 'Smash' }, { playing: true, game: 'Smash' }],
    ['PLAYING', { name: 'Smash' }, { playing: true, game: 'Smash' }],
    ['INACTIVE', { name: 'Smash' }, { playing: false }],
    ['OFFLINE', {}, { playing: false }],
    ['SOMETHING', { name: 'Smash' }, { playing: false }],
    ['ONLINE', {}, { playing: false }],
  ])('%s %o', (state, game, expected) => expect(toPresence({ state, game })).toMatchObject(expected));
  it('identifies games by store link, or else by name', () => {
    const smash = { name: 'Smash', imageUri: 'https://a.nintendo.net/i' };
    expect(toPresence({ state: 'ONLINE', game: { ...smash, shopUri: 'https://ec.nintendo.com/apps/01006A800016E000/US?lang=en-US' } }))
      .toMatchObject({ gameId: '01006a800016e000', iconUrl: smash.imageUri });
    expect(toPresence({ state: 'ONLINE', game: smash })).toMatchObject({ gameId: expect.stringMatching(/^name-[0-9a-f]{16}$/) });
  });
  it('keeps timing, in ms', () => {
    const game = { name: 'Smash', totalPlayTime: 90, firstPlayedAt: 1_700_000_000 };
    expect(toPresence({ state: 'ONLINE', updatedAt: 1_800_000_000, game }))
      .toMatchObject({ changedAt: 1_800_000_000_000, totalMinutes: 90, firstPlayedAt: 1_700_000_000_000 });
    expect(toPresence({ state: 'OFFLINE', updatedAt: 1_800_000_000, logoutAt: 1_799_999_990, game: {} }))
      .toEqual({ playing: false, changedAt: 1_800_000_000_000, loggedOutAt: 1_799_999_990_000 });
  });
  it.each([0, -1, undefined])('leaves out timing of %s', (value) => {
    const presence = toPresence({ state: 'ONLINE', updatedAt: value, game: { name: 'Smash', totalPlayTime: value, firstPlayedAt: value } });
    for (const name of ['changedAt', 'totalMinutes', 'firstPlayedAt']) expect(presence).not.toHaveProperty(name);
  });
});

it('accepts times in seconds or milliseconds', () => {
  expect(toMs(1_800_000_000)).toBe(1_800_000_000_000);
  expect(toMs(1_800_000_000_123)).toBe(1_800_000_000_123);
});

describe('client', () => {
  let store: Store;
  let logins: number;
  let client: ReturnType<typeof makeClient>;
  const error = (status: number) => Object.assign(new Error('nope'), { status });
  const makeClient = () => ({
    onTokenExpired: null as (() => Promise<unknown>) | null,
    getUserByFriendCode: vi.fn(async () => ({ nsaId: 'n1', name: 'Robin' })),
    getFriendCodeUrl: vi.fn(async () => ({ friendCode: '1234-5678-9012' })),
    getFriendList: vi.fn(async () => ({ friends: [{ nsaId: 'n1', presence: { state: 'ONLINE', game: { name: 'Smash' } } }] })),
    getReceivedFriendRequests: vi.fn(async () => ({ friendRequests: [{ id: 'r1', createdAt: 1_800_000_000, sender: { nsaId: 'n1' } }] })),
    acceptFriendRequest: vi.fn(async () => ({})),
    deleteFriend: vi.fn(async () => ({})),
  });
  const coral = {
    loginWithSessionToken: vi.fn(async () => ({ login: ++logins })),
    createWithSavedToken: vi.fn(() => client),
  };
  const api = () => createNintendoApi(store, coral as unknown as CoralFactory);

  beforeEach(() => {
    store = openStore(':memory:', createCipher(randomBytes(32)));
    store.setSecret('botSession', 'session');
    logins = 0;
    client = makeClient();
    vi.clearAllMocks();
  });

  it('signs in once for simultaneous calls, and reuses it after a restart', async () => {
    const first = api();
    await Promise.all([first.listFriends(), first.listRequests()]);
    await api().listFriends();
    expect(logins).toBe(1);
    expect(coral.createWithSavedToken).toHaveBeenLastCalledWith({ login: 1 });
  });
  it('saves a renewed login', async () => {
    await api().listFriends();
    expect(await client.onTokenExpired!()).toEqual({ login: 2 });
    expect(JSON.parse(store.getSecret('botAuth')!)).toEqual({ login: 2 });
  });
  it.each([9403, 9427])('drops a login Nintendo rejects with %i', async (status) => {
    const nintendo = api();
    client.getFriendList.mockRejectedValueOnce(error(status));
    await expect(nintendo.listFriends()).rejects.toThrow();
    expect(store.getSecret('botAuth')).toBeNull();
    await nintendo.listFriends();
    expect(logins).toBe(2);
  });
  it('retries after a failed sign-in', async () => {
    const nintendo = api();
    coral.loginWithSessionToken.mockRejectedValueOnce(new Error('down'));
    await expect(nintendo.listFriends()).rejects.toThrow('down');
    await expect(nintendo.listFriends()).resolves.toHaveLength(1);
  });
  it('says how to sign in', async () => {
    store.setSecret('botSession', null);
    await expect(api().listFriends()).rejects.toMatchObject({ name: 'BotNotSignedIn' });
  });
  it('maps results', async () => {
    const nintendo = api();
    expect(await nintendo.lookupCode('1234-5678-9012')).toEqual({ nsaId: 'n1', nickname: 'Robin' });
    expect(await nintendo.listFriends()).toMatchObject([{ nsaId: 'n1', presence: { playing: true, game: 'Smash' } }]);
    expect(await nintendo.listRequests()).toEqual([{ id: 'r1', nsaId: 'n1', createdAt: 1_800_000_000_000 }]);
  });
  it.each([9408, 9402])('returns null for status %i', async (status) => {
    client.getUserByFriendCode.mockRejectedValue(error(status));
    expect(await api().lookupCode('1234-5678-9012')).toBeNull();
  });
  it('does not hide other lookup errors', async () => {
    client.getUserByFriendCode.mockRejectedValue(error(9500));
    await expect(api().lookupCode('1234-5678-9012')).rejects.toThrow();
  });
});
