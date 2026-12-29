import { createHash } from 'node:crypto';
import { addUserAgent, setClientAuthentication } from 'nxapi';
import CoralApi, { CoralStatus, type CoralAuthData } from 'nxapi/coral';
import type { NintendoApi, Presence, Store } from './types.js';

interface CoralClient {
  onTokenExpired: (() => Promise<CoralAuthData | void>) | null;
  getUserByFriendCode(code: string): Promise<{ nsaId: string; name: string }>;
  getFriendCodeUrl(): Promise<{ friendCode: string }>;
  getFriendList(): Promise<{ friends: { nsaId: string; presence: RawPresence }[] }>;
  getReceivedFriendRequests(): Promise<{ friendRequests: { id: string; createdAt: number; sender: { nsaId: string } }[] }>;
  acceptFriendRequest(id: string): Promise<unknown>;
  deleteFriend(nsaId: string): Promise<unknown>;
}

export interface CoralFactory {
  loginWithSessionToken(token: string): Promise<CoralAuthData>;
  createWithSavedToken(data: CoralAuthData): CoralClient;
}

interface RawPresence {
  state: string;
  updatedAt?: number;
  logoutAt?: number;
  /** Play time is in minutes, and negative if hidden. */
  game: { name?: string; imageUri?: string; shopUri?: string; totalPlayTime?: number; firstPlayedAt?: number };
}

const NOT_FOUND = new Set<unknown>([CoralStatus.USER_NOT_FOUND, CoralStatus.RESOURCE_NOT_FOUND]);
const BAD_LOGIN = new Set<unknown>([CoralStatus.INVALID_TOKEN, CoralStatus.TOKEN_EXPIRED, CoralStatus.UNAUTHORISED, CoralStatus.UPGRADE_REQUIRED]);

export class BotNotSignedIn extends Error {
  override name = 'BotNotSignedIn';
}

export function configureNxapi(clientId: string) {
  // Otherwise one failed config download lasts until a restart.
  process.env.NXAPI_REMOTE_CONFIG_FALLBACK ??= '1';
  addUserAgent('nsslack/0.0.0');
  setClientAuthentication({ id: clientId, scope: 'ca:gf ca:er ca:dr' });
}

/** Returns 1234-5678-9012. */
export function normalizeFriendCode(input: string): string | null {
  const match = /^(?:SW)?(\d{4})(\d{4})(\d{4})$/i.exec(input.replace(/[\s\p{Pd}]/gu, ''));
  return match ? match.slice(1).join('-') : null;
}

/** Nintendo's ID from the store link, since names vary by language. */
function gameIdOf(name: string, shopUri = ''): string {
  const id = /^https:\/\/ec\.nintendo\.com\/apps\/([0-9a-f]{16})\b/i.exec(shopUri)?.[1];
  return id?.toLowerCase() ?? `name-${createHash('sha256').update(name).digest('hex').slice(0, 16)}`;
}

export const toMs = (time: number) => (time < 1e12 ? time * 1000 : time);
const known = (value: number | undefined): value is number => value !== undefined && value > 0;

export function toPresence({ state, updatedAt, logoutAt, game }: RawPresence): Presence {
  const playing = state === 'ONLINE' || state === 'PLAYING';
  const changed = known(updatedAt) && { changedAt: toMs(updatedAt) };
  if (!playing || !game.name) return { playing: false, ...changed, ...(known(logoutAt) && { loggedOutAt: toMs(logoutAt) }) };
  return {
    playing: true, game: game.name, gameId: gameIdOf(game.name, game.shopUri), iconUrl: game.imageUri || null, ...changed,
    ...(known(game.totalPlayTime) && { totalMinutes: game.totalPlayTime }),
    ...(known(game.firstPlayedAt) && { firstPlayedAt: toMs(game.firstPlayedAt) }),
  };
}

const statusOf = (err: unknown) => (err as { status?: unknown } | null)?.status;

export function createNintendoApi(store: Store, coral: CoralFactory = CoralApi): NintendoApi {
  let client: Promise<CoralClient> | null = null;

  async function login(): Promise<CoralAuthData> {
    const session = store.getSecret('botSession');
    if (!session) throw new BotNotSignedIn('Bot is not signed in. Run npm run bot:login');
    const auth = await coral.loginWithSessionToken(session);
    store.setSecret('botAuth', JSON.stringify(auth));
    return auth;
  }

  async function connect(): Promise<CoralClient> {
    const saved = store.getSecret('botAuth');
    const connected = coral.createWithSavedToken(saved ? (JSON.parse(saved) as CoralAuthData) : await login());
    connected.onTokenExpired = login;
    return connected;
  }

  async function call<T>(work: (client: CoralClient) => Promise<T>): Promise<T> {
    client ??= connect();
    const current = client;
    let connected: CoralClient;
    try {
      connected = await current;
    } catch (err) {
      if (client === current) client = null;
      throw err;
    }
    try {
      return await work(connected);
    } catch (err) {
      if (BAD_LOGIN.has(statusOf(err)) && client === current) {
        client = null;
        store.setSecret('botAuth', null);
      }
      throw err;
    }
  }

  return {
    async lookupCode(code) {
      try {
        const user = await call((c) => c.getUserByFriendCode(code));
        return { nsaId: user.nsaId, nickname: user.name };
      } catch (err) {
        if (NOT_FOUND.has(statusOf(err))) return null;
        throw err;
      }
    },
    botFriendCode: async () => (await call((c) => c.getFriendCodeUrl())).friendCode,
    async listFriends() {
      const { friends } = await call((c) => c.getFriendList());
      return friends.map((f) => ({ nsaId: f.nsaId, presence: toPresence(f.presence) }));
    },
    async listRequests() {
      const { friendRequests } = await call((c) => c.getReceivedFriendRequests());
      return friendRequests.map((r) => ({ id: r.id, nsaId: r.sender.nsaId, createdAt: toMs(r.createdAt) }));
    },
    async accept(requestId) {
      await call((c) => c.acceptFriendRequest(requestId));
    },
    async removeFriend(nsaId) {
      await call((c) => c.deleteFriend(nsaId));
    },
  };
}
