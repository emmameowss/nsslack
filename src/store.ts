import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import type { Cipher } from './crypto.js';
import type { Link, LinkPatch, LinkState, Store, UserKey } from './types.js';

const COLUMNS = {
  slackToken: 'slack_token',
  nsaId: 'nsa_id',
  nickname: 'nickname',
  codeLast4: 'code_last4',
  state: 'state',
  waitingSince: 'waiting_since',
  lastRequested: 'last_requested',
  lastText: 'last_text',
  lastEmoji: 'last_emoji',
  lastExpiresAt: 'last_expires_at',
  savedText: 'saved_text',
  savedEmoji: 'saved_emoji',
  savedExpiresAt: 'saved_expires_at',
} as const satisfies Record<keyof LinkPatch, string>;

type Row = Record<string, string | number | null>;

export function openStore(path: string, cipher: Cipher): Store {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS links (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      slack_token TEXT NOT NULL,
      nsa_id TEXT UNIQUE,
      nickname TEXT,
      code_last4 TEXT,
      state TEXT NOT NULL DEFAULT 'new',
      waiting_since INTEGER,
      last_requested TEXT,
      last_text TEXT,
      last_emoji TEXT,
      last_expires_at INTEGER,
      saved_text TEXT,
      saved_emoji TEXT,
      saved_expires_at INTEGER,
      PRIMARY KEY (team_id, user_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  `);

  const check = db.prepare("SELECT value FROM secrets WHERE name = 'keyCheck'").get() as Row | undefined;
  if (check) {
    try {
      cipher.decrypt(check.value as string);
    } catch {
      db.close();
      throw new Error("ENCRYPTION_KEY doesn't match this database. Put the old key back, or move the database away to start over.");
    }
  } else {
    db.prepare("INSERT INTO secrets (name, value) VALUES ('keyCheck', ?)").run(cipher.encrypt('ok'));
  }

  const toLink = (row: Row): Link => ({
    teamId: row.team_id as string,
    userId: row.user_id as string,
    slackToken: cipher.decrypt(row.slack_token as string),
    nsaId: row.nsa_id as string | null,
    nickname: row.nickname as string | null,
    codeLast4: row.code_last4 as string | null,
    state: row.state as LinkState,
    waitingSince: row.waiting_since as number | null,
    lastRequested: row.last_requested as string | null,
    lastText: row.last_text as string | null,
    lastEmoji: row.last_emoji as string | null,
    lastExpiresAt: row.last_expires_at as number | null,
    savedText: row.saved_text as string | null,
    savedEmoji: row.saved_emoji as string | null,
    savedExpiresAt: row.saved_expires_at as number | null,
  });

  const byKey = db.prepare('SELECT * FROM links WHERE team_id = ? AND user_id = ?');
  const byNsaId = db.prepare('SELECT * FROM links WHERE nsa_id = ?');
  const one = (row: unknown) => (row ? toLink(row as Row) : null);

  return {
    getLink: ({ teamId, userId }: UserKey) => one(byKey.get(teamId, userId)),
    getLinkByNsaId: (nsaId) => one(byNsaId.get(nsaId)),
    listLinks: () => db.prepare('SELECT * FROM links ORDER BY team_id, user_id').all().map((row) => toLink(row as Row)),
    saveSignIn({ teamId, userId }, slackToken) {
      db.prepare(`INSERT INTO links (team_id, user_id, slack_token) VALUES (?, ?, ?)
        ON CONFLICT DO UPDATE SET slack_token = excluded.slack_token`).run(teamId, userId, cipher.encrypt(slackToken));
    },
    updateLink({ teamId, userId }, patch) {
      const entries = (Object.keys(COLUMNS) as (keyof LinkPatch)[])
        .filter((name) => patch[name] !== undefined)
        .map((name) => [COLUMNS[name], name === 'slackToken' ? cipher.encrypt(patch.slackToken!) : patch[name]!] as const);
      if (!entries.length) return;
      db.prepare(`UPDATE links SET ${entries.map(([column]) => `${column} = ?`).join(', ')} WHERE team_id = ? AND user_id = ?`)
        .run(...entries.map(([, value]) => value), teamId, userId);
    },
    deleteLink({ teamId, userId }) {
      db.prepare('DELETE FROM links WHERE team_id = ? AND user_id = ?').run(teamId, userId);
    },
    getSecret(name) {
      const row = db.prepare('SELECT value FROM secrets WHERE name = ?').get(name) as Row | undefined;
      return row ? cipher.decrypt(row.value as string) : null;
    },
    setSecret(name, value) {
      if (value === null) db.prepare('DELETE FROM secrets WHERE name = ?').run(name);
      else db.prepare('INSERT OR REPLACE INTO secrets (name, value) VALUES (?, ?)').run(name, cipher.encrypt(value));
    },
    backup: async (target) => {
      await backup(db, target);
    },
    close: () => db.close(),
  };
}
