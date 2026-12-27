import type { Config, SlackApi, SlackStatus } from './types.js';

const SCOPES = ['users.profile:read', 'users.profile:write'];
const REVOKED = new Set(['token_revoked', 'invalid_auth', 'account_inactive']);
// Slack escapes these when reading, so undo it before writing.
const unescape = (text: string) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
/** Where Slack keeps custom and standard emojis. */
export const EMOJI_HOSTS = ['https://emoji.slack-edge.com', 'https://a.slack-edge.com'];
const TIMEOUT_MS = 15_000;

export class SlackTokenRevoked extends Error {
  override name = 'SlackTokenRevoked';
}

export class SlackBadEmoji extends Error {
  override name = 'SlackBadEmoji';
}

export class SlackRateLimited extends Error {
  override name = 'SlackRateLimited';
  constructor(readonly retryAfterMs: number) {
    super('Slack rate limit');
  }
}

interface Reply {
  ok?: boolean;
  error?: string;
  profile?: {
    status_text?: string;
    status_emoji?: string;
    status_expiration?: number;
    status_emoji_display_info?: { display_url?: string }[];
  };
  team?: { id?: string };
  authed_user?: { id?: string; scope?: string; access_token?: string };
}

type SlackConfig = Pick<Config, 'baseUrl' | 'slackClientId' | 'slackClientSecret' | 'slackTeamId'>;

export function createSlackApi(config: SlackConfig, fetchImpl: typeof fetch = fetch): SlackApi {
  const redirectUri = `${config.baseUrl}/slack/callback`;

  async function call(method: string, form: Record<string, string>, token?: string): Promise<Reply> {
    const res = await fetchImpl(`https://slack.com/api/${method}`, {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429) throw new SlackRateLimited((Number(res.headers.get('retry-after')) || 60) * 1000);
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
    const reply = (await res.json()) as Reply;
    if (reply.ok) return reply;
    if (reply.error && REVOKED.has(reply.error)) throw new SlackTokenRevoked(reply.error);
    if (reply.error?.includes('emoji')) throw new SlackBadEmoji(reply.error);
    throw new Error(`${method}: ${reply.error}`);
  }

  const toStatus = ({ profile }: Reply): SlackStatus => {
    const url = URL.parse(profile?.status_emoji_display_info?.[0]?.display_url ?? '');
    return {
      text: profile?.status_text ?? '',
      emoji: profile?.status_emoji ?? '',
      expiresAt: profile?.status_expiration ? profile.status_expiration * 1000 : null,
      ...(url && EMOJI_HOSTS.includes(url.origin) ? { emojiUrl: url.href } : {}),
    };
  };

  const setProfile = (token: string, text: string, emoji: string, expiration: number) =>
    call('users.profile.set', {
      profile: JSON.stringify({ status_text: text, status_emoji: emoji, status_expiration: expiration }),
    }, token);

  return {
    authorizeUrl(state) {
      const url = new URL('https://slack.com/oauth/v2/authorize');
      url.search = new URLSearchParams({
        client_id: config.slackClientId, user_scope: SCOPES.join(','), redirect_uri: redirectUri, state, team: config.slackTeamId,
      }).toString();
      return url.href;
    },
    async exchangeCode(code) {
      const { team, authed_user: user } = await call('oauth.v2.access', {
        code, client_id: config.slackClientId, client_secret: config.slackClientSecret, redirect_uri: redirectUri,
      });
      if (!team?.id || !user?.id || !user.access_token) throw new Error('oauth.v2.access: incomplete reply');
      const granted = user.scope?.split(',') ?? [];
      if (!SCOPES.every((scope) => granted.includes(scope))) throw new Error('oauth.v2.access: missing scope');
      return { teamId: team.id, userId: user.id, token: user.access_token };
    },
    getStatus: async (token) => toStatus(await call('users.profile.get', {}, token)),
    setStatus: async (token, text, emoji, expiresAt) =>
      toStatus(await setProfile(token, text, emoji, Math.floor(expiresAt / 1000))),
    restoreStatus: async (token, { text, emoji, expiresAt }) => {
      await setProfile(token, unescape(text), emoji, Math.floor((expiresAt ?? 0) / 1000));
    },
    clearStatus: async (token) => {
      await setProfile(token, '', '', 0);
    },
    revoke: async (token) => {
      await call('auth.revoke', {}, token);
    },
  };
}
