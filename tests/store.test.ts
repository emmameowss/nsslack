import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createCipher } from '../src/crypto.js';
import { openStore } from '../src/store.js';

const cipher = createCipher(randomBytes(32));
const A = { teamId: 'T1', userId: 'U1' };
const B = { teamId: 'T1', userId: 'U2' };

describe('cipher', () => {
  it('round-trips, differently each time', () => {
    expect(cipher.decrypt(cipher.encrypt('hello ™'))).toBe('hello ™');
    expect(cipher.encrypt('a')).not.toBe(cipher.encrypt('a'));
  });
  it('rejects tampering', () => {
    const sealed = Buffer.from(cipher.encrypt('hello'), 'base64');
    sealed[sealed.length - 1]! ^= 1;
    expect(() => cipher.decrypt(sealed.toString('base64'))).toThrow();
  });
});

describe('store', () => {
  it('keeps an existing link on sign-in', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'one');
    expect(store.getLink(A)).toMatchObject({ ...A, state: 'new', slackToken: 'one', nsaId: null });
    store.updateLink(A, { state: 'connected', nsaId: 'n1', nickname: 'Robin' });
    store.saveSignIn(A, 'two');
    expect(store.getLink(A)).toMatchObject({ state: 'connected', nsaId: 'n1', nickname: 'Robin', slackToken: 'two' });
    expect(store.getLinkByNsaId('n1')?.userId).toBe('U1');
  });
  it('allows one Slack user per Nintendo account', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'x');
    store.saveSignIn(B, 'x');
    store.updateLink(A, { nsaId: 'n1' });
    expect(() => store.updateLink(B, { nsaId: 'n1' })).toThrow();
  });
  it('separates workspaces and deletes one link', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'x');
    store.saveSignIn({ teamId: 'T2', userId: 'U1' }, 'y');
    store.deleteLink(A);
    expect(store.listLinks().map((l) => l.teamId)).toEqual(['T2']);
  });
  it('moves everything to another account', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'old');
    store.updateLink(A, { state: 'paused', nsaId: 'n1', nickname: 'Robin', bio: 'hi' });
    store.saveGame({ id: 'g1', name: 'Smash', iconUrl: null }, 1);
    store.setEmoji(A, 'g1', ':boom:');
    store.setHidden(A, 'g1', true);
    store.startSession(A, { gameId: 'g1', startedAt: 1, lastSeenAt: 2, approximate: false });
    store.saveTotal(A, 'g1', { minutes: 90, firstPlayedAt: 1 });
    store.setApiKey(A, 'hash-a', 5);
    const before = store.getHistory(A, 'owner');
    store.moveLink(A, B, { slackToken: 'new' });
    expect(store.getLink(A)).toBeNull();
    expect(store.getLink(B)).toMatchObject({ ...B, state: 'paused', nsaId: 'n1', nickname: 'Robin', bio: 'hi', slackToken: 'new' });
    expect(store.getEmojis(B).get('g1')?.emoji).toBe(':boom:');
    expect(store.getHidden(B)).toEqual(new Set(['g1']));
    expect(before.sessions).toHaveLength(1);
    expect(store.getHistory(B, 'owner')).toEqual(before);
    expect(store.getHistory(A, 'owner')).toEqual({ sessions: [], totals: new Map() });
    expect(store.getLinkByApiKey('hash-a')?.userId).toBe('U2');
  });
  it('replaces what the other account had', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'a');
    store.saveSignIn(B, 'b');
    store.setEmoji(A, 'g1', ':boom:');
    store.setEmoji(B, 'g1', ':cat:');
    store.setEmoji(B, 'g2', ':cat:');
    store.setApiKey(B, 'hash-b', 5);
    store.moveLink(A, B, {});
    expect([...store.getEmojis(B)]).toEqual([['g1', { emoji: ':boom:', rejected: false }]]);
    expect(store.getLinkByApiKey('hash-b')).toBeNull();
    expect(store.listLinks()).toHaveLength(1);
  });
  it('changes nothing if the move fails', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'a');
    store.saveSignIn(B, 'b');
    store.setEmoji(A, 'g1', ':boom:');
    store.setEmoji(B, 'g1', ':cat:');
    store.saveSignIn({ teamId: 'T1', userId: 'U3' }, 'c');
    store.updateLink({ teamId: 'T1', userId: 'U3' }, { nsaId: 'n3' });
    const before = store.listLinks();
    expect(() => store.moveLink(A, B, { nsaId: 'n3' })).toThrow('UNIQUE');
    expect(store.listLinks()).toEqual(before);
    expect(store.getEmojis(A).get('g1')?.emoji).toBe(':boom:');
    expect(store.getEmojis(B).get('g1')?.emoji).toBe(':cat:');
  });
  it('sets and removes secrets', () => {
    const store = openStore(':memory:', cipher);
    store.setSecret('botAuth', 'a');
    store.setSecret('botAuth', 'b');
    expect(store.getSecret('botAuth')).toBe('b');
    store.setSecret('botAuth', null);
    expect(store.getSecret('botAuth')).toBeNull();
  });
  it('refuses the wrong key without touching the data', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'nsslack-')), 'db.sqlite');
    const store = openStore(path, cipher);
    store.saveSignIn(A, 'x');
    store.close();
    expect(() => openStore(path, createCipher(randomBytes(32)))).toThrow("ENCRYPTION_KEY doesn't match");
    expect(openStore(path, cipher).getLink(A)?.slackToken).toBe('x');
  });
  it('stores no plain-text tokens and can be backed up', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nsslack-'));
    const store = openStore(join(dir, 'db.sqlite'), cipher);
    store.saveSignIn(A, 'xoxp-secret');
    store.setSecret('botSession', 'bot-secret');
    await store.backup(join(dir, 'copy.sqlite'));
    store.close();
    for (const file of readdirSync(dir)) {
      const data = readFileSync(join(dir, file)).toString('latin1');
      expect(data).not.toContain('xoxp-secret');
      expect(data).not.toContain('bot-secret');
    }
    expect(openStore(join(dir, 'copy.sqlite'), cipher).getLink(A)?.slackToken).toBe('xoxp-secret');
  });
});

describe('config', () => {
  const env = {
    BASE_URL: 'https://x.example/', ENCRYPTION_KEY: randomBytes(32).toString('base64'), SESSION_SECRET: 's'.repeat(32),
    SLACK_CLIENT_ID: 'a', SLACK_CLIENT_SECRET: 'b', SLACK_TEAM_ID: 'T1', NXAPI_AUTH_CLIENT_ID: 'c', SOURCE_URL: 'https://src.example',
  };
  it('reads settings', () => {
    expect(loadConfig(env)).toMatchObject({ baseUrl: 'https://x.example', port: 3000, dbPath: 'data/nsslack.sqlite', alertWebhookUrl: null, adminUserIds: [] });
    expect(loadConfig({ ...env, ADMIN_USER_IDS: 'U012AB, W34' }).adminUserIds).toEqual(['U012AB', 'W34']);
  });
  it('names everything missing', () => {
    expect(() => loadConfig({ ...env, SLACK_TEAM_ID: '', SOURCE_URL: undefined })).toThrow(/SLACK_TEAM_ID, SOURCE_URL/);
  });
  it.each([{ ENCRYPTION_KEY: 'short' }, { SESSION_SECRET: 'short' }, { BASE_URL: 'http://x.example' }, { PORT: 'abc' }, { ADMIN_USER_IDS: '@robin' }])('rejects %o', (bad) => {
    expect(() => loadConfig({ ...env, ...bad })).toThrow(Object.keys(bad)[0]);
  });
});

describe('games', () => {
  const smash = { id: 'g1', name: 'Smash', iconUrl: 'https://x.nintendo.net/a' };

  it('lists the last played first and keeps icons', () => {
    const store = openStore(':memory:', cipher);
    store.saveGame(smash, 1);
    store.saveGame({ id: 'g2', name: 'animal crossing', iconUrl: null }, 2);
    store.saveGame({ ...smash, iconUrl: null }, 3);
    expect(store.gamesWithoutIcon()).toEqual([{ id: 'g1', iconUrl: smash.iconUrl }]);
    store.saveIcon('g1', { type: 'image/png', body: new Uint8Array([1, 2]) });
    expect(store.gamesWithoutIcon()).toEqual([]);
    expect(store.listGames()).toEqual([
      { id: 'g1', name: 'Smash', hasIcon: true }, { id: 'g2', name: 'animal crossing', hasIcon: false },
    ]);
    expect(store.getIcon('g1')).toEqual({ type: 'image/png', body: new Uint8Array([1, 2]) });
    expect(store.getIcon('g2')).toBeNull();
    expect(store.getGame('g1')).toEqual({ id: 'g1', name: 'Smash', hasIcon: true });
    expect(store.getGame('nope')).toBeNull();
  });
  it('keeps emojis per person, and deletes them with the person', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'x');
    store.setEmoji(A, 'g1', ':a:');
    store.setEmoji({ ...A, userId: 'other' }, 'g1', ':b:');
    store.rejectEmoji(A, 'g1', ':old:');
    expect(store.getEmojis(A).get('g1')).toEqual({ emoji: ':a:', rejected: false });
    store.rejectEmoji(A, 'g1', ':a:');
    expect(store.getEmojis(A).get('g1')?.rejected).toBe(true);
    store.setEmoji(A, 'g1', ':c:');
    expect(store.getEmojis(A).get('g1')).toEqual({ emoji: ':c:', rejected: false });
    store.setHidden(A, 'g1', true);
    store.setHidden(A, 'g1', true);
    store.setHidden(A, 'g2', true);
    store.setHidden(A, 'g2', false);
    expect(store.getHidden(A)).toEqual(new Set(['g1']));
    expect(store.getHidden({ ...A, userId: 'other' }).size).toBe(0);
    store.deleteLink(A);
    expect(store.getHidden(A).size).toBe(0);
    expect(store.getEmojis(A).size).toBe(0);
    expect(store.getEmojis({ ...A, userId: 'other' }).size).toBe(1);
    store.setEmoji({ ...A, userId: 'other' }, 'g1', null);
    expect(store.getEmojis({ ...A, userId: 'other' }).size).toBe(0);
  });
  it('upgrades a database from before emojis', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'nsslack-')), 'db.sqlite');
    const old = openStore(path, cipher);
    old.saveSignIn(A, 'x');
    old.updateLink(A, { lastRequested: 'Playing Smash' });
    old.close();
    const db = new DatabaseSync(path);
    db.exec('ALTER TABLE links DROP COLUMN last_requested_emoji; ALTER TABLE links DROP COLUMN last_emoji_url; ALTER TABLE links DROP COLUMN show_playing; ALTER TABLE links DROP COLUMN show_history; ALTER TABLE links DROP COLUMN bio; ALTER TABLE links DROP COLUMN is_public; ALTER TABLE links DROP COLUMN default_emoji; ALTER TABLE links DROP COLUMN default_emoji_rejected; ALTER TABLE links DROP COLUMN wording; ALTER TABLE links DROP COLUMN last_tried; ALTER TABLE links DROP COLUMN last_status_at; ALTER TABLE links DROP COLUMN last_game_name; ALTER TABLE links DROP COLUMN last_game_icon_url; DROP TABLE play_sessions; DROP TABLE game_totals; DROP TABLE hidden_games; DROP TABLE games; DROP TABLE emojis');
    db.close();
    const store = openStore(path, cipher);
    expect(store.getLink(A)).toMatchObject({ slackToken: 'x', lastRequested: 'Playing Smash', lastRequestedEmoji: null, lastEmojiUrl: null, showPlaying: false, showHistory: false, bio: null, isPublic: false, defaultEmoji: null, defaultEmojiRejected: false, wording: null, lastTried: null, lastStatusAt: null, lastGameName: null, lastGameIconUrl: null });
    store.updateLink(A, { defaultEmoji: ':a:', defaultEmojiRejected: true, wording: 'at {game}' });
    expect(store.getLink(A)).toMatchObject({ defaultEmoji: ':a:', defaultEmojiRejected: true, wording: 'at {game}' });
    expect(store.getHistory(A, 'owner').sessions).toEqual([]);
  });
});

it('lists everyone with a profile, people playing first', () => {
  const store = openStore(':memory:', cipher);
  const game = { id: 'g1', name: 'Smash', hasIcon: false };
  store.saveGame({ id: 'g1', name: 'Smash', iconUrl: null }, 1);
  const add = (userId: string, patch = {}) => {
    store.saveSignIn({ teamId: 'T1', userId }, 'x');
    store.updateLink({ teamId: 'T1', userId }, { state: 'connected', slackName: userId, lastGameId: 'g1', lastExpiresAt: 100, ...patch });
  };
  add('nothing', { isPublic: true, bio: 'hi' });
  add('history', { showHistory: true });
  add('zed', { showPlaying: true });
  add('paused', { showPlaying: true, state: 'paused' });
  add('expired', { showPlaying: true, lastExpiresAt: 50 });
  add('hidden', { showPlaying: true });
  store.setHidden({ teamId: 'T1', userId: 'hidden' }, 'g1', true);
  expect(store.listPeople('T1', 50)).toEqual([
    { userId: 'zed', name: 'zed', avatarUrl: null, game },
    ...['expired', 'hidden', 'history', 'paused'].map((userId) => ({ userId, name: userId, avatarUrl: null, game: null })),
  ]);
  expect(store.listPeople('T2', 50)).toEqual([]);
});

describe('history', () => {
  const T = 1_800_000_000_000;
  const open = () => {
    const store = openStore(':memory:', cipher);
    for (const k of [A, B]) store.saveSignIn(k, 'x');
    for (const id of ['g1', 'g2']) store.saveGame({ id, name: id.toUpperCase(), iconUrl: null }, T);
    return store;
  };
  const session = (gameId: string, startedAt: number) => ({ gameId, startedAt, lastSeenAt: startedAt + 60_000, approximate: false });

  it('saves, updates and ends sessions per person', () => {
    const store = open();
    store.startSession(A, session('g1', T));
    const { id } = store.latestSession(A)!;
    store.updateSession(id, { lastSeenAt: T + 120_000, approximate: true });
    store.endSession(A, T + 180_000);
    expect(store.latestSession(A)).toEqual({ id, gameId: 'g1', startedAt: T, lastSeenAt: T + 120_000, endedAt: T + 120_000, approximate: true, final: true });
    expect(store.latestSession(B)).toBeNull();
  });
  it('can reopen a session', () => {
    const store = open();
    store.startSession(A, session('g1', T));
    const { id } = store.latestSession(A)!;
    store.updateSession(id, { endedAt: T + 60_000 });
    store.updateSession(id, { endedAt: null });
    expect(store.latestSession(A)).toMatchObject({ endedAt: null, final: false });
  });
  it('leaves hidden games out for others only', () => {
    const store = open();
    store.startSession(A, session('g1', T));
    store.startSession(A, session('g2', T + 120_000));
    for (const id of ['g1', 'g2']) store.saveTotal(A, id, { minutes: 90, firstPlayedAt: T });
    store.setHidden(A, 'g1', true);
    const games = (viewer: 'owner' | 'others') => store.getHistory(A, viewer).sessions.map((s) => s.game.name);
    expect(games('owner')).toEqual(['G1', 'G2']);
    expect(games('others')).toEqual(['G2']);
    expect([...store.getHistory(A, 'others').totals.keys()]).toEqual(['g2']);
  });
  it('drops a total that became hidden, but not the first-played date', () => {
    const store = open();
    store.saveTotal(A, 'g1', { minutes: 90, firstPlayedAt: T });
    store.saveTotal(A, 'g1', { minutes: null, firstPlayedAt: null });
    expect(store.getHistory(A, 'owner').totals.get('g1')).toEqual({ minutes: null, firstPlayedAt: T });
  });
  it('is deleted with the person', () => {
    const store = open();
    for (const k of [A, B]) {
      store.startSession(k, session('g1', T));
      store.saveTotal(k, 'g1', { minutes: 90, firstPlayedAt: T });
    }
    store.deleteLink(A);
    expect(store.getHistory(A, 'owner')).toEqual({ sessions: [], totals: new Map() });
    expect(store.getHistory(B, 'owner')).toMatchObject({ sessions: [{ gameId: 'g1' }] });
    expect(store.getHistory(B, 'owner').totals.size).toBe(1);
  });
  it('keeps one api key each, and deletes it with the link', () => {
    const store = openStore(':memory:', cipher);
    store.saveSignIn(A, 'x');
    store.saveSignIn(B, 'y');
    store.setApiKey(A, 'old', 1);
    store.markApiKeyUsed(A, 2);
    expect(store.getApiKey(A)).toEqual({ createdAt: 1, lastUsedAt: 2 });
    store.setApiKey(A, 'new', 3);
    store.setApiKey(B, 'other', 4);
    expect(store.getApiKey(A)).toEqual({ createdAt: 3, lastUsedAt: null });
    expect(store.getLinkByApiKey('old')).toBeNull();
    expect(store.getLinkByApiKey('new')?.userId).toBe('U1');
    store.deleteApiKey(B);
    expect(store.getApiKey(B)).toBeNull();
    expect(store.getLinkByApiKey('other')).toBeNull();
    store.deleteLink(A);
    expect(store.getApiKey(A)).toBeNull();
    store.saveSignIn(A, 'x');
    expect(store.getLinkByApiKey('new')).toBeNull();
  });
});
