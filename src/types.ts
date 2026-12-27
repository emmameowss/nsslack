export interface Config {
  baseUrl: string;
  sessionSecret: string;
  slackTeamId: string;
  sourceUrl: string;
}

export interface UserKey {
  teamId: string;
  userId: string;
}

export type LinkState = 'new' | 'waiting' | 'connected' | 'paused';

export interface Link extends UserKey {
  nickname: string | null;
  codeLast4: string | null;
  state: LinkState;
  /** Status text we last asked Slack to show. */
  lastRequested: string | null;
  /** Epoch ms. */
  lastExpiresAt: number | null;
}

export interface Store {
  getLink(key: UserKey): Link | null;
  saveSignIn(key: UserKey, slackToken: string): void;
}

export interface SlackApi {
  authorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<UserKey & { token: string }>;
  revoke(token: string): Promise<void>;
}

export interface NintendoApi {
  botFriendCode(): Promise<string>;
}

export type LookupResult =
  | { ok: true; user: { nsaId: string; nickname: string } }
  | { ok: false; reason: 'invalid' | 'not_found' | 'claimed' };

export interface Links {
  lookup(key: UserKey, code: string): Promise<LookupResult>;
  /** Confirms this user's last lookup. */
  confirm(key: UserKey): Promise<'ok' | 'expired' | 'claimed'>;
  cancel(key: UserKey): Promise<void>;
  pause(key: UserKey): Promise<void>;
  resume(key: UserKey): Promise<void>;
  disconnect(key: UserKey): Promise<void>;
}

export interface Worker {
  health(): { lastSuccessAt: number | null };
}
