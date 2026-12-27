// Signs the bot in to Nintendo. Run once.
import { createInterface } from 'node:readline/promises';
import CoralApi, { NintendoAccountSessionAuthorisationCoral } from 'nxapi/coral';
import { loadConfig } from '../src/config.js';
import { createCipher } from '../src/crypto.js';
import { configureNxapi } from '../src/nintendo.js';
import { openStore } from '../src/store.js';

try {
  const config = loadConfig(process.env);
  configureNxapi(config.nxapiClientId);

  const auth = NintendoAccountSessionAuthorisationCoral.create();
  console.log(`\n1. Open this and sign in as the BOT account:\n\n${auth.authorise_url}\n`);
  console.log('2. Right-click "Select this person" and copy the link.\n');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const link = (await rl.question('3. Paste the link here: ')).trim();
  rl.close();
  if (!link.startsWith('npf71b963c1b7b6d119://auth#')) throw new Error('That is not the right link. Run this again.');

  const { session_token } = await auth.getSessionToken(new URLSearchParams(new URL(link).hash.slice(1)));
  const data = await CoralApi.loginWithSessionToken(session_token);

  const store = openStore(config.dbPath, createCipher(config.encryptionKey));
  store.setSecret('botSession', session_token);
  store.setSecret('botAuth', JSON.stringify(data));
  store.close();
  console.log(`Signed in as ${data.nsoAccount.user.name}. Restart the server if it's running.`);
} catch (err) {
  // Message only: full errors can include tokens.
  console.error(err instanceof Error ? err.message : 'Sign-in failed');
  process.exitCode = 1;
}
