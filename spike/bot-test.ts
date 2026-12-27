// Throwaway: proves the bot can accept a friend and see their game.
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { addUserAgent, setClientAuthentication } from 'nxapi';
import CoralApi, { NintendoAccountSessionAuthorisationCoral } from 'nxapi/coral';

const SESSION = new URL('.session', import.meta.url);
const [command, friendCode] = process.argv.slice(2);

const clientId = process.env.NXAPI_AUTH_CLIENT_ID;
if (!clientId) fail('Set NXAPI_AUTH_CLIENT_ID first.');

addUserAgent('switch-slack-status/0.0.1');
setClientAuthentication({ id: clientId, scope: 'ca:gf ca:er ca:dr' });

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const log = (...args: unknown[]) => console.log(new Date().toLocaleTimeString(), ...args);

// Message only: full nxapi errors can include tokens.
const describe = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : 'Unknown error');

async function login() {
  const auth = NintendoAccountSessionAuthorisationCoral.create();
  console.log(`\n1. Open this and sign in as the BOT account:\n\n${auth.authorise_url}\n`);
  console.log('2. Right-click "Select this person" and copy the link.\n');

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const link = (await rl.question('3. Paste the link here: ')).trim();
  rl.close();

  if (!link.startsWith('npf71b963c1b7b6d119://auth#')) fail('That is not the right link. Run login again.');

  const params = new URLSearchParams(new URL(link).hash.slice(1));
  const { session_token } = await auth.getSessionToken(params);
  await writeFile(SESSION, session_token, { mode: 0o600 });
  console.log('Signed in.');
}

async function connect() {
  const token = await readFile(SESSION, 'utf8').catch(() => fail('Run login first.'));
  const { nso, data } = await CoralApi.createWithSessionToken(token);
  log(`Signed in as ${data.nsoAccount.user.name}`);
  return nso;
}

async function accept(code: string) {
  const nso = await connect();
  const user = await nso.getUserByFriendCode(code);
  log(`Found ${user.name}`);

  const { friends } = await nso.getFriendList();
  if (friends.some((f) => f.nsaId === user.nsaId)) return log('Already friends. Run watch.');

  const { friendCode: botCode } = await nso.getFriendCodeUrl();
  log(`Send a friend request from your Switch to ${botCode}`);

  for (let i = 0; i < 40; i++) {
    const { friendRequests } = await nso.getReceivedFriendRequests();
    const request = friendRequests.find((r) => r.sender.nsaId === user.nsaId);
    if (request) {
      await nso.acceptFriendRequest(request.id);
      return log(`accepted (createdAt ${request.createdAt})`);
    }
    await sleep(15_000);
  }
  fail('No request arrived in 10 minutes.');
}

async function onlyFriend(nso: CoralApi) {
  const { friends } = await nso.getFriendList();
  if (friends.length !== 1) fail(`Bot has ${friends.length} friends; pass a friend code.`);
  return friends[0].nsaId;
}

async function watch(code: string) {
  const nso = await connect();
  const nsaId = code ? (await nso.getUserByFriendCode(code)).nsaId : await onlyFriend(nso);

  for (;;) {
    try {
      const { friends } = await nso.getFriendList();
      const friend = friends.find((f) => f.nsaId === nsaId);
      if (!friend) log('Not on the friends list');
      else log(friend.presence.state, 'name' in friend.presence.game ? friend.presence.game.name : '-');
    } catch (err) {
      log('ERROR', describe(err));
    }
    await sleep(60_000);
  }
}

// SW-1234-5678-9012 → 1234-5678-9012
const digits = friendCode?.replace(/\D/g, '') ?? '';
const code = digits.replace(/(\d{4})(\d{4})(\d{4})/, '$1-$2-$3');
const usage = 'Usage: bot-test.ts login | accept <friend-code> | watch [friend-code]';

const needsCode = command === 'accept' || (command === 'watch' && friendCode);
if (needsCode && digits.length !== 12) fail(usage);

try {
  if (command === 'login') await login();
  else if (command === 'accept') await accept(code);
  else if (command === 'watch') await watch(code);
  else fail(usage);
} catch (err) {
  fail(describe(err));
}
