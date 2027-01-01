import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SlackBadEmoji, SlackMissingScope, SlackRateLimited, SlackTokenRevoked, createSlackApi } from '../src/slack.js';
import { isOurs } from '../src/status.js';

const config = { baseUrl: 'https://x.example', slackClientId: 'id', slackClientSecret: 'shh', slackTeamId: 'T1' };
const SCOPES = 'users.profile:read,users.profile:write';
let reply: { body: unknown; status?: number; headers?: Record<string, string> };
const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
  new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: reply.headers }));
const slack = createSlackApi(config, fetchMock);
const sent = () => {
  const [url, init] = fetchMock.mock.lastCall!;
  return { url: String(url), auth: new Headers(init!.headers).get('authorization'), form: init!.body as URLSearchParams };
};

beforeEach(() => {
  fetchMock.mockClear();
  reply = { body: { ok: true } };
});

describe('sign-in', () => {
  it('asks for only the scopes it needs', () => {
    const url = new URL(slack.authorizeUrl('abc'));
    expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'id', user_scope: `${SCOPES},emoji:read`, redirect_uri: 'https://x.example/slack/callback', state: 'abc', team: 'T1',
    });
  });
  it('returns the user token', async () => {
    reply.body = { ok: true, team: { id: 'T1' }, authed_user: { id: 'U1', scope: SCOPES, access_token: 'xoxp' } };
    expect(await slack.exchangeCode('c')).toEqual({ teamId: 'T1', userId: 'U1', token: 'xoxp' });
    expect(Object.fromEntries(sent().form)).toMatchObject({ code: 'c', client_id: 'id', client_secret: 'shh' });
  });
  it('rejects a missing scope', async () => {
    reply.body = { ok: true, team: { id: 'T1' }, authed_user: { id: 'U1', scope: 'users.profile:read', access_token: 'xoxp' } };
    await expect(slack.exchangeCode('c')).rejects.toThrow('scope');
  });
});

describe('status', () => {
  it('sets no expiry and returns what Slack stored', async () => {
    const stored = 'Playing Mario &amp; Luigi:tm:';
    reply.body = { ok: true, profile: { status_text: stored, status_emoji: ':video_game:', status_expiration: 0 } };
    const saved = await slack.setStatus('tok', 'Playing Mario & Luigi™', ':video_game:');
    expect(saved).toMatchObject({ text: stored, emoji: ':video_game:', expiresAt: null });
    expect(sent().auth).toBe('Bearer tok');
    expect(JSON.parse(sent().form.get('profile')!)).toEqual({
      status_text: 'Playing Mario & Luigi™', status_emoji: ':video_game:', status_expiration: 0,
    });
    expect(isOurs(await slack.getStatus('tok'), saved)).toBe(true);
  });
  it("reads the emoji's picture, only from Slack", async () => {
    const withUrl = (display_url: string) => {
      reply.body = { ok: true, profile: { status_text: 'x', status_emoji: ':smash:', status_emoji_display_info: [{ emoji_name: 'smash', display_url }] } };
      return slack.getStatus('tok');
    };
    const url = 'https://emoji.slack-edge.com/T1/smash/abc.png';
    expect((await withUrl(url)).emojiUrl).toBe(url);
    expect((await withUrl('https://evil.example/a.png')).emojiUrl).toBeUndefined();
    expect((await withUrl('junk')).emojiUrl).toBeUndefined();
  });
  it('reads their name and picture', async () => {
    const image_72 = 'https://avatars.slack-edge.com/a_72.png';
    reply.body = { ok: true, profile: { display_name: 'Rob &amp; Co', real_name: 'Robin', image_72 } };
    expect(await slack.getStatus('tok')).toMatchObject({ name: 'Rob & Co', avatarUrl: image_72 });
    reply.body = { ok: true, profile: { display_name: '', real_name: 'Robin', image_72: 'https://evil.example/a.png' } };
    const plain = await slack.getStatus('tok');
    expect(plain.name).toBe('Robin');
    expect(plain.avatarUrl).toBeUndefined();
  });
  it('puts back a status, undoing Slack\'s escaping', async () => {
    reply.body = { ok: true, profile: { status_text: 'R&amp;D &lt;3 &amp;lt;', status_emoji: ':pizza:', status_expiration: 0 } };
    const theirs = await slack.getStatus('tok');
    expect(theirs.expiresAt).toBeNull();
    await slack.restoreStatus('tok', { ...theirs, expiresAt: 1_800_000_000_000 });
    expect(JSON.parse(sent().form.get('profile')!)).toEqual({
      status_text: 'R&D <3 &lt;', status_emoji: ':pizza:', status_expiration: 1_800_000_000,
    });
  });
  it('clears both fields', async () => {
    await slack.clearStatus('tok');
    expect(JSON.parse(sent().form.get('profile')!)).toEqual({ status_text: '', status_emoji: '', status_expiration: 0 });
  });
});

describe('emojis', () => {
  it('lists custom ones, with pictures only from Slack', async () => {
    const url = 'https://emoji.slack-edge.com/T1/blobcat/a.png';
    reply.body = { ok: true, emoji: { blobcat: url, cat: 'alias:blobcat', evil: 'https://evil.example/a.png', junk: 'junk' } };
    expect(await slack.listEmojis('tok')).toEqual(new Map([['blobcat', url], ['cat', 'alias:blobcat']]));
  });
  it('knows when they signed in without it', async () => {
    reply.body = { ok: false, error: 'missing_scope' };
    await expect(slack.listEmojis('tok')).rejects.toBeInstanceOf(SlackMissingScope);
  });
});

describe('errors', () => {
  it.each(['token_revoked', 'invalid_auth', 'account_inactive'])('%s means revoked', async (error) => {
    reply.body = { ok: false, error };
    await expect(slack.getStatus('tok')).rejects.toBeInstanceOf(SlackTokenRevoked);
  });
  it("knows when Slack doesn't have an emoji", async () => {
    reply.body = { ok: false, error: 'profile_status_set_failed_not_valid_emoji' };
    await expect(slack.setStatus('tok', 'x', ':nope:')).rejects.toBeInstanceOf(SlackBadEmoji);
  });
  it('reports how long to wait', async () => {
    reply = { body: {}, status: 429, headers: { 'retry-after': '30' } };
    const err = await slack.getStatus('tok').catch((e) => e);
    expect(err).toBeInstanceOf(SlackRateLimited);
    expect(err.retryAfterMs).toBe(30_000);
  });
  it('fails on anything else', async () => {
    reply.body = { ok: false, error: 'fatal_error' };
    await expect(slack.revoke('tok')).rejects.toThrow('auth.revoke: fatal_error');
    reply = { body: 'oops', status: 500 };
    await expect(slack.getStatus('tok')).rejects.toThrow('500');
  });
});
