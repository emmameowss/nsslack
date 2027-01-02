export interface Config {
  baseUrl: string;
  port: number;
  dbPath: string;
  encryptionKey: Buffer;
  sessionSecret: string;
  slackClientId: string;
  slackClientSecret: string;
  slackTeamId: string;
  nxapiClientId: string;
  alertWebhookUrl: string | null;
  sourceUrl: string;
  /** Slack IDs of people who can open /admin. */
  adminUserIds: string[];
}

export interface UserKey {
  teamId: string;
  userId: string;
}

export type LinkState = 'new' | 'waiting' | 'connected' | 'paused';

export interface Link extends UserKey {
  slackToken: string;
  nsaId: string | null;
  nickname: string | null;
  codeLast4: string | null;
  state: LinkState;
  waitingSince: number | null;
  /** Status text we last asked Slack to show. */
  lastRequested: string | null;
  lastRequestedEmoji: string | null;
  lastEmojiUrl: string | null;
  lastGameId: string | null;
  /** As Nintendo sent them to this person. Editions can share a game ID. */
  lastGameName: string | null;
  lastGameIconUrl: string | null;
  /** Status text we last sent, even if Slack's reply got lost. */
  lastTried: string | null;
  /** They chose to be on the playing page. */
  showPlaying: boolean;
  /** They let others see their history. */
  showHistory: boolean;
  /** Shown on their profile. Kept if they stop sharing. */
  bio: string | null;
  /** Their profile opens without signing in, if they share anything. */
  isPublic: boolean;
  /** For games without their own. Null means the controller. */
  defaultEmoji: string | null;
  /** Slack doesn't have it. */
  defaultEmojiRejected: boolean;
  /** Status text with {game} in it. Null means the usual one. */
  wording: string | null;
  /** Others only see these if they share something. */
  slackName: string | null;
  slackAvatarUrl: string | null;
  /** What Slack stored, which can differ. */
  lastText: string | null;
  lastEmoji: string | null;
  /** When we last set or cleared it. */
  lastStatusAt: number | null;
  /** When we clear it ourselves if Nintendo stops answering. Epoch ms, like all times here. */
  lastExpiresAt: number | null;
  /** Their own status, to put back after the game. */
  savedText: string | null;
  savedEmoji: string | null;
  savedExpiresAt: number | null;
}

export type LinkPatch = Partial<Omit<Link, keyof UserKey>>;
export type SecretName = 'botSession' | 'botAuth';

export interface SeenGame {
  id: string;
  name: string;
  iconUrl: string | null;
}

export interface Icon {
  type: string;
  body: Uint8Array;
}

/** Rejected means Slack doesn't have it. */
export interface EmojiChoice {
  emoji: string;
  rejected: boolean;
}

export interface Game {
  id: string;
  name: string;
  hasIcon: boolean;
}

export interface GameTotal {
  /** Null if Nintendo didn't say. */
  minutes: number | null;
  firstPlayedAt: number | null;
}

export interface HistoryData {
  /** Oldest first. */
  sessions: (PlaySession & { game: Game })[];
  /** Nintendo's all-time totals, by game ID. */
  totals: Map<string, GameTotal>;
}

/** Someone with a profile. */
export interface Person {
  userId: string;
  name: string;
  avatarUrl: string | null;
  /** What they're playing now, if they share it. */
  game: Game | null;
}

export interface ApiKeyInfo {
  createdAt: number;
  lastUsedAt: number | null;
}

export interface Store {
  getLink(key: UserKey): Link | null;
  getLinkByNsaId(nsaId: string): Link | null;
  listLinks(): Link[];
  /** Creates a new link, or only replaces the token. */
  saveSignIn(key: UserKey, slackToken: string): void;
  updateLink(key: UserKey, patch: LinkPatch): void;
  /** Also deletes their emojis, hidden games, history and API key. */
  deleteLink(key: UserKey): void;
  /** Moves all of that to another account, replacing anything it had. All or nothing. */
  moveLink(from: UserKey, to: UserKey, patch: LinkPatch): void;
  /** Replaces their old key, if any. Only the hash is kept. */
  setApiKey(key: UserKey, hash: string, now: number): void;
  deleteApiKey(key: UserKey): void;
  getApiKey(key: UserKey): ApiKeyInfo | null;
  markApiKeyUsed(key: UserKey, now: number): void;
  getLinkByApiKey(hash: string): Link | null;
  saveGame(game: SeenGame, playedAt: number): void;
  /** Last played first. */
  listGames(): Game[];
  getGame(id: string): Game | null;
  gamesWithoutIcon(): { id: string; iconUrl: string }[];
  saveIcon(gameId: string, icon: Icon): void;
  getIcon(gameId: string): Icon | null;
  /** Art for what people are playing now that isn't saved yet. IDs come from artId. */
  missingArt(): { id: string; iconUrl: string }[];
  saveArt(id: string, icon: Icon): void;
  hasArt(id: string): boolean;
  getArt(id: string): Icon | null;
  /** One person's emojis, by game ID. */
  getEmojis(key: UserKey): Map<string, EmojiChoice>;
  setEmoji(key: UserKey, gameId: string, emoji: string | null): void;
  /** Does nothing if they've since picked another. */
  rejectEmoji(key: UserKey, gameId: string, emoji: string): void;
  /** IDs of games they don't want shown. */
  getHidden(key: UserKey): Set<string>;
  setHidden(key: UserKey, gameId: string, hidden: boolean): void;
  latestSession(key: UserKey): PlaySession | null;
  startSession(key: UserKey, session: NewSession): void;
  updateSession(id: number, patch: SessionPatch): void;
  /** Ends the newest session for good, at its last-seen time. Approximate if that was a while ago. */
  endSession(key: UserKey, now: number): void;
  saveTotal(key: UserKey, gameId: string, total: GameTotal): void;
  /** For others, hidden games are left out. */
  getHistory(key: UserKey, viewer: 'owner' | 'others'): HistoryData;
  /** People who share anything. Those playing now come first, then by name. */
  listPeople(teamId: string, now: number): Person[];
  getSecret(name: SecretName): string | null;
  setSecret(name: SecretName, value: string | null): void;
  backup(path: string): Promise<void>;
  close(): void;
}

export interface SlackStatus {
  text: string;
  emoji: string;
  /** Null if it doesn't expire. */
  expiresAt: number | null;
  /** The emoji's picture, if Slack said. */
  emojiUrl?: string;
  /** Whose status it is. */
  name?: string;
  avatarUrl?: string;
}

export interface SlackApi {
  authorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<UserKey & { token: string }>;
  getStatus(token: string): Promise<SlackStatus>;
  /** Returns the status as Slack stored it. */
  setStatus(token: string, text: string, emoji: string): Promise<SlackStatus>;
  /** Puts back a status read with getStatus. */
  restoreStatus(token: string, status: SlackStatus): Promise<void>;
  clearStatus(token: string): Promise<void>;
  revoke(token: string): Promise<void>;
  /** Custom ones only. Each name has a URL, or `alias:` and another name. */
  listEmojis(token: string): Promise<Map<string, string>>;
}

export type Presence =
  | { playing: true; game: string; gameId: string; iconUrl: string | null; changedAt?: number; totalMinutes?: number; firstPlayedAt?: number }
  | { playing: false; changedAt?: number; loggedOutAt?: number };

export interface NewSession {
  gameId: string;
  startedAt: number;
  lastSeenAt: number;
  /** We lost track for a bit, so the times are a best guess. */
  approximate: boolean;
}

export interface PlaySession extends NewSession {
  id: number;
  /** Null while running. */
  endedAt: number | null;
  /** Never rejoined, e.g. after a pause. */
  final: boolean;
}

export type SessionPatch = Partial<Pick<PlaySession, 'lastSeenAt' | 'endedAt' | 'approximate'>>;

export interface NintendoUser {
  nsaId: string;
  nickname: string;
}

export interface FriendRequest {
  id: string;
  nsaId: string;
  createdAt: number;
}

export interface NintendoApi {
  lookupCode(code: string): Promise<NintendoUser | null>;
  botFriendCode(): Promise<string>;
  listFriends(): Promise<{ nsaId: string; presence: Presence }[]>;
  listRequests(): Promise<FriendRequest[]>;
  accept(requestId: string): Promise<void>;
  removeFriend(nsaId: string): Promise<void>;
}

export type LookupResult =
  | { ok: true; user: NintendoUser }
  | { ok: false; reason: 'invalid' | 'not_found' | 'claimed' };

/** Stuck means moved, but the old status wasn't cleared. Gone means there's nothing to move. */
export type MoveResult = 'moved' | 'stuck' | 'same' | 'taken' | 'gone';

export interface Links {
  lookup(key: UserKey, code: string): Promise<LookupResult>;
  /** Confirms this user's last lookup. */
  confirm(key: UserKey): Promise<'ok' | 'expired' | 'claimed'>;
  cancel(key: UserKey): Promise<void>;
  pause(key: UserKey): Promise<void>;
  resume(key: UserKey): Promise<void>;
  /** False if their Slack status couldn't be cleared. */
  disconnect(key: UserKey): Promise<boolean>;
  /** Moves everything to another Slack account they've just signed in to. */
  move(from: UserKey, to: UserKey, slackToken: string): Promise<MoveResult>;
  /** Replaces our status with theirs, if they had one. Caller holds the lock. */
  endStatus(link: Link): Promise<void>;
}

export interface Health {
  lastSuccessAt: number | null;
  /** Null unless Nintendo is failing. */
  nintendoError: string | null;
  retryAt: number | null;
  slackPausedUntil: number | null;
  /** People whose Slack update failed in the last check. */
  failedUpdates: number;
}

export interface Worker {
  tick(): Promise<void>;
  /** Accepts requests from people who just started waiting. True if any were. */
  checkRequests(): Promise<boolean>;
  health(): Health;
}
