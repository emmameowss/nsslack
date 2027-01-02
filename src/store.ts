import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import type { Cipher } from './crypto.js';
import { artId } from './icons.js';
import { BREAK_MS } from './sessions.js';
import type { Game, Link, LinkPatch, LinkState, PlaySession, SessionPatch, Store, UserKey } from './types.js';

const COLUMNS = {
  slackToken: 'slack_token',
  nsaId: 'nsa_id',
  nickname: 'nickname',
  codeLast4: 'code_last4',
  state: 'state',
  waitingSince: 'waiting_since',
  lastRequested: 'last_requested',
  lastRequestedEmoji: 'last_requested_emoji',
  lastEmojiUrl: 'last_emoji_url',
  lastGameId: 'last_game_id',
  lastGameName: 'last_game_name',
  lastGameIconUrl: 'last_game_icon_url',
  showPlaying: 'show_playing',
  showHistory: 'show_history',
  bio: 'bio',
  isPublic: 'is_public',
  defaultEmoji: 'default_emoji',
  defaultEmojiRejected: 'default_emoji_rejected',
  wording: 'wording',
  lastTried: 'last_tried',
  slackName: 'slack_name',
  slackAvatarUrl: 'slack_avatar_url',
  lastText: 'last_text',
  lastEmoji: 'last_emoji',
  lastStatusAt: 'last_status_at',
  lastExpiresAt: 'last_expires_at',
  savedText: 'saved_text',
  savedEmoji: 'saved_emoji',
  savedExpiresAt: 'saved_expires_at',
} as const satisfies Record<keyof LinkPatch, string>;

const SESSION_COLUMNS = {
  lastSeenAt: 'last_seen_at',
  endedAt: 'ended_at',
  approximate: 'approximate',
} as const satisfies Record<keyof SessionPatch, string>;

/** Everything kept per person. */
const PERSON_TABLES = ['emojis', 'hidden_games', 'play_sessions', 'game_totals', 'api_keys', 'links'];

type Row = Record<string, string | number | null>;

/** Takes the current time. */
const IS_SHOWN_PLAYING = `state = 'connected' AND show_playing = 1 AND last_expires_at > ? AND NOT EXISTS (SELECT 1 FROM hidden_games AS h
  WHERE h.team_id = links.team_id AND h.user_id = links.user_id AND h.game_id = last_game_id)`;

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
      last_requested_emoji TEXT,
      last_emoji_url TEXT,
      last_game_id TEXT,
      last_game_name TEXT,
      last_game_icon_url TEXT,
      show_playing INTEGER NOT NULL DEFAULT 0,
      show_history INTEGER NOT NULL DEFAULT 0,
      bio TEXT,
      is_public INTEGER NOT NULL DEFAULT 0,
      default_emoji TEXT,
      default_emoji_rejected INTEGER NOT NULL DEFAULT 0,
      wording TEXT,
      last_tried TEXT,
      slack_name TEXT,
      slack_avatar_url TEXT,
      last_text TEXT,
      last_emoji TEXT,
      last_status_at INTEGER,
      last_expires_at INTEGER,
      saved_text TEXT,
      saved_emoji TEXT,
      saved_expires_at INTEGER,
      PRIMARY KEY (team_id, user_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      icon_url TEXT,
      icon_type TEXT,
      icon BLOB,
      last_played_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS art (id TEXT PRIMARY KEY, type TEXT NOT NULL, body BLOB NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS emojis (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      rejected INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (team_id, user_id, game_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS hidden_games (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      PRIMARY KEY (team_id, user_id, game_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS play_sessions (
      id INTEGER PRIMARY KEY,
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      ended_at INTEGER,
      approximate INTEGER NOT NULL DEFAULT 0,
      final INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS play_sessions_by_person ON play_sessions (team_id, user_id, started_at);
    CREATE TABLE IF NOT EXISTS game_totals (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      game_id TEXT NOT NULL,
      minutes INTEGER,
      first_played_at INTEGER,
      PRIMARY KEY (team_id, user_id, game_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS api_keys (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      last_used_at INTEGER,
      PRIMARY KEY (team_id, user_id)
    ) STRICT;
  `);
  // Added after launch.
  const columns = db.prepare("SELECT name FROM pragma_table_info('links')").all().map((row) => row.name);
  const added = [
    'last_requested_emoji TEXT', 'last_emoji_url TEXT', 'last_game_id TEXT',
    'show_playing INTEGER NOT NULL DEFAULT 0', 'slack_name TEXT', 'slack_avatar_url TEXT',
    'show_history INTEGER NOT NULL DEFAULT 0', 'bio TEXT', 'is_public INTEGER NOT NULL DEFAULT 0',
    'default_emoji TEXT', 'default_emoji_rejected INTEGER NOT NULL DEFAULT 0', 'wording TEXT', 'last_tried TEXT', 'last_status_at INTEGER',
    'last_game_name TEXT', 'last_game_icon_url TEXT',
  ];
  for (const column of added) {
    if (!columns.includes(column.split(' ')[0]!)) db.exec(`ALTER TABLE links ADD COLUMN ${column}`);
  }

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
    lastRequestedEmoji: row.last_requested_emoji as string | null,
    lastEmojiUrl: row.last_emoji_url as string | null,
    lastGameId: row.last_game_id as string | null,
    lastGameName: row.last_game_name as string | null,
    lastGameIconUrl: row.last_game_icon_url as string | null,
    showPlaying: row.show_playing === 1,
    showHistory: row.show_history === 1,
    bio: row.bio as string | null,
    isPublic: row.is_public === 1,
    defaultEmoji: row.default_emoji as string | null,
    defaultEmojiRejected: row.default_emoji_rejected === 1,
    wording: row.wording as string | null,
    lastTried: row.last_tried as string | null,
    slackName: row.slack_name as string | null,
    slackAvatarUrl: row.slack_avatar_url as string | null,
    lastText: row.last_text as string | null,
    lastEmoji: row.last_emoji as string | null,
    lastStatusAt: row.last_status_at as number | null,
    lastExpiresAt: row.last_expires_at as number | null,
    savedText: row.saved_text as string | null,
    savedEmoji: row.saved_emoji as string | null,
    savedExpiresAt: row.saved_expires_at as number | null,
  });

  const toSession = (row: Row): PlaySession => ({
    id: row.id as number,
    gameId: row.game_id as string,
    startedAt: row.started_at as number,
    lastSeenAt: row.last_seen_at as number,
    endedAt: row.ended_at as number | null,
    approximate: row.approximate === 1,
    final: row.final === 1,
  });

  const toPerson = (row: Row) => ({
    userId: row.user_id as string, name: (row.slack_name as string | null) ?? 'someone', avatarUrl: row.slack_avatar_url as string | null,
  });
  const toGame = (row: Row): Game => ({ id: row.id as string, name: row.name as string, hasIcon: row.has_icon === 1 });

  const byKey = db.prepare('SELECT * FROM links WHERE team_id = ? AND user_id = ?');
  const byNsaId = db.prepare('SELECT * FROM links WHERE nsa_id = ?');
  const hasArt = (id: string) => db.prepare('SELECT 1 FROM art WHERE id = ?').get(id) !== undefined;
  const one = (row: unknown) => (row ? toLink(row as Row) : null);

  function updateLink({ teamId, userId }: UserKey, patch: LinkPatch) {
    const entries = (Object.keys(COLUMNS) as (keyof LinkPatch)[])
      .filter((name) => patch[name] !== undefined)
      .map((name) => {
        const value = name === 'slackToken' ? cipher.encrypt(patch.slackToken!) : patch[name]!;
        return [COLUMNS[name], typeof value === 'boolean' ? Number(value) : value] as const;
      });
    if (!entries.length) return;
    db.prepare(`UPDATE links SET ${entries.map(([column]) => `${column} = ?`).join(', ')} WHERE team_id = ? AND user_id = ?`)
      .run(...entries.map(([, value]) => value), teamId, userId);
  }

  function deleteLink({ teamId, userId }: UserKey) {
    for (const table of PERSON_TABLES) db.prepare(`DELETE FROM ${table} WHERE team_id = ? AND user_id = ?`).run(teamId, userId);
  }

  return {
    getLink: ({ teamId, userId }: UserKey) => one(byKey.get(teamId, userId)),
    getLinkByNsaId: (nsaId) => one(byNsaId.get(nsaId)),
    listLinks: () => db.prepare('SELECT * FROM links ORDER BY team_id, user_id').all().map((row) => toLink(row as Row)),
    saveSignIn({ teamId, userId }, slackToken) {
      db.prepare(`INSERT INTO links (team_id, user_id, slack_token) VALUES (?, ?, ?)
        ON CONFLICT DO UPDATE SET slack_token = excluded.slack_token`).run(teamId, userId, cipher.encrypt(slackToken));
    },
    updateLink,
    deleteLink,
    moveLink(from, to, patch) {
      db.exec('BEGIN IMMEDIATE');
      try {
        deleteLink(to);
        for (const table of PERSON_TABLES) {
          db.prepare(`UPDATE ${table} SET team_id = ?, user_id = ? WHERE team_id = ? AND user_id = ?`).run(to.teamId, to.userId, from.teamId, from.userId);
        }
        updateLink(to, patch);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    setApiKey({ teamId, userId }, hash, now) {
      db.prepare('INSERT OR REPLACE INTO api_keys (team_id, user_id, hash, created_at) VALUES (?, ?, ?, ?)').run(teamId, userId, hash, now);
    },
    deleteApiKey({ teamId, userId }) {
      db.prepare('DELETE FROM api_keys WHERE team_id = ? AND user_id = ?').run(teamId, userId);
    },
    getApiKey({ teamId, userId }) {
      const row = db.prepare('SELECT created_at, last_used_at FROM api_keys WHERE team_id = ? AND user_id = ?').get(teamId, userId);
      return row ? { createdAt: row.created_at as number, lastUsedAt: row.last_used_at as number | null } : null;
    },
    markApiKeyUsed({ teamId, userId }, now) {
      db.prepare('UPDATE api_keys SET last_used_at = ? WHERE team_id = ? AND user_id = ?').run(now, teamId, userId);
    },
    getLinkByApiKey: (hash) => one(db.prepare('SELECT links.* FROM links JOIN api_keys USING (team_id, user_id) WHERE hash = ?').get(hash)),
    listPeople(teamId, now) {
      const rows = db.prepare(`SELECT user_id, slack_name, slack_avatar_url, id, name, icon IS NOT NULL AS has_icon
        FROM links LEFT JOIN games ON id = last_game_id AND ${IS_SHOWN_PLAYING}
        WHERE team_id = ? AND (show_playing = 1 OR show_history = 1)
        ORDER BY id IS NULL, slack_name COLLATE NOCASE`).all(now, teamId) as Row[];
      return rows.map((row) => ({ ...toPerson(row), game: row.id === null ? null : toGame(row) }));
    },
    saveGame({ id, name, iconUrl }, playedAt) {
      db.prepare(`INSERT INTO games (id, name, icon_url, last_played_at) VALUES (?, ?, ?, ?)
        ON CONFLICT DO UPDATE SET icon_url = coalesce(excluded.icon_url, icon_url), last_played_at = excluded.last_played_at`)
        .run(id, name, iconUrl, playedAt);
    },
    listGames: () => (db.prepare('SELECT id, name, icon IS NOT NULL AS has_icon FROM games ORDER BY last_played_at DESC, name COLLATE NOCASE').all() as Row[])
      .map((row) => ({ id: row.id as string, name: row.name as string, hasIcon: row.has_icon === 1 })),
    getGame(id) {
      const row = db.prepare('SELECT name, icon IS NOT NULL AS has_icon FROM games WHERE id = ?').get(id);
      return row ? { id, name: row.name as string, hasIcon: row.has_icon === 1 } : null;
    },
    gamesWithoutIcon: () => (db.prepare('SELECT id, icon_url FROM games WHERE icon IS NULL AND icon_url IS NOT NULL').all() as Row[])
      .map((row) => ({ id: row.id as string, iconUrl: row.icon_url as string })),
    saveIcon(id, { type, body }) {
      db.prepare('UPDATE games SET icon_type = ?, icon = ? WHERE id = ?').run(type, body, id);
    },
    getIcon(id) {
      const row = db.prepare('SELECT icon_type, icon FROM games WHERE id = ? AND icon IS NOT NULL').get(id);
      return row ? { type: row.icon_type as string, body: row.icon as Uint8Array } : null;
    },
    missingArt: () => (db.prepare('SELECT DISTINCT last_game_icon_url AS url FROM links WHERE last_game_icon_url IS NOT NULL').all() as Row[])
      .map((row) => ({ id: artId(row.url as string), iconUrl: row.url as string }))
      .filter(({ id }) => !hasArt(id)),
    saveArt(id, { type, body }) {
      db.prepare('INSERT OR REPLACE INTO art (id, type, body) VALUES (?, ?, ?)').run(id, type, body);
    },
    hasArt,
    getArt(id) {
      const row = db.prepare('SELECT type, body FROM art WHERE id = ?').get(id);
      return row ? { type: row.type as string, body: row.body as Uint8Array } : null;
    },
    getEmojis({ teamId, userId }) {
      const rows = db.prepare('SELECT game_id, emoji, rejected FROM emojis WHERE team_id = ? AND user_id = ?').all(teamId, userId) as Row[];
      return new Map(rows.map((row) => [row.game_id as string, { emoji: row.emoji as string, rejected: row.rejected === 1 }]));
    },
    setEmoji({ teamId, userId }, gameId, emoji) {
      if (emoji === null) {
        db.prepare('DELETE FROM emojis WHERE team_id = ? AND user_id = ? AND game_id = ?').run(teamId, userId, gameId);
      } else {
        db.prepare('INSERT OR REPLACE INTO emojis (team_id, user_id, game_id, emoji) VALUES (?, ?, ?, ?)')
          .run(teamId, userId, gameId, emoji);
      }
    },
    rejectEmoji({ teamId, userId }, gameId, emoji) {
      db.prepare('UPDATE emojis SET rejected = 1 WHERE team_id = ? AND user_id = ? AND game_id = ? AND emoji = ?')
        .run(teamId, userId, gameId, emoji);
    },
    getHidden({ teamId, userId }) {
      const rows = db.prepare('SELECT game_id FROM hidden_games WHERE team_id = ? AND user_id = ?').all(teamId, userId);
      return new Set(rows.map((row) => row.game_id as string));
    },
    setHidden({ teamId, userId }, gameId, hidden) {
      db.prepare(hidden
        ? 'INSERT OR IGNORE INTO hidden_games (team_id, user_id, game_id) VALUES (?, ?, ?)'
        : 'DELETE FROM hidden_games WHERE team_id = ? AND user_id = ? AND game_id = ?').run(teamId, userId, gameId);
    },
    latestSession({ teamId, userId }) {
      const row = db.prepare('SELECT * FROM play_sessions WHERE team_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1').get(teamId, userId);
      return row ? toSession(row as Row) : null;
    },
    startSession({ teamId, userId }, { gameId, startedAt, lastSeenAt, approximate }) {
      db.prepare('INSERT INTO play_sessions (team_id, user_id, game_id, started_at, last_seen_at, approximate) VALUES (?, ?, ?, ?, ?, ?)')
        .run(teamId, userId, gameId, startedAt, lastSeenAt, Number(approximate));
    },
    updateSession(id, patch) {
      const names = (Object.keys(SESSION_COLUMNS) as (keyof SessionPatch)[]).filter((name) => patch[name] !== undefined);
      if (!names.length) return;
      const values = names.map((name) => (patch[name] === null ? null : Number(patch[name])));
      db.prepare(`UPDATE play_sessions SET ${names.map((name) => `${SESSION_COLUMNS[name]} = ?`).join(', ')} WHERE id = ?`).run(...values, id);
    },
    endSession({ teamId, userId }, now) {
      db.prepare(`UPDATE play_sessions SET approximate = approximate OR (ended_at IS NULL AND ? - last_seen_at >= ?), ended_at = coalesce(ended_at, last_seen_at), final = 1
        WHERE id = (SELECT max(id) FROM play_sessions WHERE team_id = ? AND user_id = ?)`).run(now, BREAK_MS, teamId, userId);
    },
    saveTotal({ teamId, userId }, gameId, { minutes, firstPlayedAt }) {
      db.prepare(`INSERT INTO game_totals (team_id, user_id, game_id, minutes, first_played_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT DO UPDATE SET minutes = excluded.minutes, first_played_at = coalesce(excluded.first_played_at, first_played_at)`)
        .run(teamId, userId, gameId, minutes, firstPlayedAt);
    },
    getHistory({ teamId, userId }, viewer) {
      const visible = viewer === 'owner' ? '' : `AND NOT EXISTS (SELECT 1 FROM hidden_games AS h
        WHERE h.team_id = p.team_id AND h.user_id = p.user_id AND h.game_id = p.game_id)`;
      const sessions = db.prepare(`SELECT p.*, name, icon IS NOT NULL AS has_icon FROM play_sessions AS p JOIN games ON games.id = p.game_id
        WHERE p.team_id = ? AND p.user_id = ? ${visible} ORDER BY started_at, p.id`).all(teamId, userId) as Row[];
      const totals = db.prepare(`SELECT * FROM game_totals AS p WHERE p.team_id = ? AND p.user_id = ? ${visible}`).all(teamId, userId) as Row[];
      return {
        sessions: sessions.map((row) => ({
          ...toSession(row), game: { id: row.game_id as string, name: row.name as string, hasIcon: row.has_icon === 1 },
        })),
        totals: new Map(totals.map((row) => [
          row.game_id as string, { minutes: row.minutes as number | null, firstPlayedAt: row.first_played_at as number | null },
        ])),
      };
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
