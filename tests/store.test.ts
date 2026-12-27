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
    expect(loadConfig(env)).toMatchObject({ baseUrl: 'https://x.example', port: 3000, dbPath: 'data/nsslack.sqlite', alertWebhookUrl: null });
  });
  it('names everything missing', () => {
    expect(() => loadConfig({ ...env, SLACK_TEAM_ID: '', SOURCE_URL: undefined })).toThrow(/SLACK_TEAM_ID, SOURCE_URL/);
  });
  it.each([{ ENCRYPTION_KEY: 'short' }, { SESSION_SECRET: 'short' }, { BASE_URL: 'http://x.example' }, { PORT: 'abc' }])('rejects %o', (bad) => {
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
    db.exec('ALTER TABLE links DROP COLUMN last_requested_emoji; ALTER TABLE links DROP COLUMN last_emoji_url; ALTER TABLE links DROP COLUMN show_playing; DROP TABLE hidden_games; DROP TABLE games; DROP TABLE emojis');
    db.close();
    const store = openStore(path, cipher);
    expect(store.getLink(A)).toMatchObject({ slackToken: 'x', lastRequested: 'Playing Smash', lastRequestedEmoji: null, lastEmojiUrl: null, showPlaying: false });
  });
});

it('lists only people who are playing and want to be shown', () => {
  const store = openStore(':memory:', cipher);
  store.saveGame({ id: 'g1', name: 'Smash', iconUrl: null }, 1);
  store.saveGame({ id: 'g2', name: 'ARMS', iconUrl: null }, 1);
  const playing = { state: 'connected', showPlaying: true, slackName: 'Robin', lastGameId: 'g1', lastExpiresAt: 100 } as const;
  const add = (userId: string, patch = {}) => {
    store.saveSignIn({ teamId: 'T1', userId }, 'x');
    store.updateLink({ teamId: 'T1', userId }, { ...playing, ...patch });
  };
  add('yes');
  add('also', { lastGameId: 'g2', slackAvatarUrl: 'https://a' });
  add('no', { showPlaying: false });
  add('paused', { state: 'paused' });
  add('stopped', { lastGameId: null });
  add('expired', { lastExpiresAt: 50 });
  expect(store.listPlaying('T1', 50)).toEqual([
    { name: 'Robin', avatarUrl: 'https://a', game: { id: 'g2', name: 'ARMS', hasIcon: false } },
    { name: 'Robin', avatarUrl: null, game: { id: 'g1', name: 'Smash', hasIcon: false } },
  ]);
  expect(store.listPlaying('T2', 50)).toEqual([]);
});
