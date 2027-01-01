import type { Config } from './types.js';

const REQUIRED = [
  'BASE_URL', 'ENCRYPTION_KEY', 'SESSION_SECRET', 'SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'SLACK_TEAM_ID',
  'NXAPI_AUTH_CLIENT_ID', 'SOURCE_URL',
] as const;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(', ')}`);
  const get = (name: (typeof REQUIRED)[number]) => env[name]!;

  const encryptionKey = Buffer.from(get('ENCRYPTION_KEY'), 'base64');
  if (encryptionKey.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes in base64');
  if (get('SESSION_SECRET').length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');

  const baseUrl = new URL(get('BASE_URL'));
  if (baseUrl.protocol !== 'https:' && baseUrl.hostname !== 'localhost') throw new Error('BASE_URL must use https');

  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a port number');

  const adminUserIds = (env.ADMIN_USER_IDS ?? '').split(/[\s,]+/).filter(Boolean);
  if (adminUserIds.some((id) => !/^[UW][A-Z0-9]+$/.test(id))) throw new Error('ADMIN_USER_IDS must be Slack member IDs, like U012ABCDEF');

  return {
    baseUrl: baseUrl.origin,
    port,
    dbPath: env.DB_PATH || 'data/nsslack.sqlite',
    encryptionKey,
    sessionSecret: get('SESSION_SECRET'),
    slackClientId: get('SLACK_CLIENT_ID'),
    slackClientSecret: get('SLACK_CLIENT_SECRET'),
    slackTeamId: get('SLACK_TEAM_ID'),
    nxapiClientId: get('NXAPI_AUTH_CLIENT_ID'),
    alertWebhookUrl: env.ALERT_WEBHOOK_URL || null,
    sourceUrl: get('SOURCE_URL'),
    adminUserIds,
  };
}
