// Disconnects someone: npm run release -- <slack-user-id>
import { loadConfig } from '../src/config.js';
import { createCipher } from '../src/crypto.js';
import { createExclusive, createLinks } from '../src/links.js';
import { configureNxapi, createNintendoApi } from '../src/nintendo.js';
import { createSlackApi } from '../src/slack.js';
import { openStore } from '../src/store.js';

try {
  const userId = process.argv[2];
  if (!userId) throw new Error('Usage: npm run release -- <slack-user-id>');
  const config = loadConfig(process.env);
  configureNxapi(config.nxapiClientId);
  const store = openStore(config.dbPath, createCipher(config.encryptionKey));
  const key = { teamId: config.slackTeamId, userId };
  if (!store.getLink(key)) throw new Error('Nobody is linked with that ID.');
  const links = createLinks({
    store, slack: createSlackApi(config), nintendo: createNintendoApi(store), exclusive: createExclusive(), now: Date.now,
  });
  await links.disconnect(key);
  store.close();
  console.log('Released.');
} catch (err) {
  console.error(err instanceof Error ? err.message : 'Release failed');
  process.exitCode = 1;
}
