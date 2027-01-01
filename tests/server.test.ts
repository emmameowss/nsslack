import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startServer } from '../src/server.js';
import type { Config } from '../src/types.js';
import { createCipher } from '../src/crypto.js';
import { openStore } from '../src/store.js';
import { key, world } from './fakes.js';

let dir: string;
let config: Config;
let server: Awaited<ReturnType<typeof startServer>> | undefined;
const { slack, nintendo } = world();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nsslack-'));
  config = {
    baseUrl: 'https://x.example', port: 0, dbPath: join(dir, 'db.sqlite'), encryptionKey: randomBytes(32), sessionSecret: 's'.repeat(32),
    slackClientId: '', slackClientSecret: '', slackTeamId: 'T1', nxapiClientId: '', alertWebhookUrl: null, sourceUrl: 'https://src.example', adminUserIds: [],
  };
  vi.spyOn(console, 'log').mockImplementation(() => {});
  nintendo.listFriends.mockReset().mockResolvedValue([]);
});
afterEach(async () => {
  await server?.stop();
  server = undefined;
});

it('serves the site and reports health', async () => {
  server = await startServer(config, { slack, nintendo });
  await vi.waitFor(async () => expect((await fetch(`http://127.0.0.1:${server!.port}/health`)).status).toBe(200));
  expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toContain('sign in with slack');
});

it('never overlaps ticks, and finishes one before stopping', async () => {
  let running = 0;
  let most = 0;
  nintendo.listFriends.mockImplementation(async () => {
    most = Math.max(most, ++running);
    await sleep(40);
    running--;
    return [];
  });
  server = await startServer(config, { slack, nintendo, tickMs: 5 });
  await vi.waitFor(() => expect(nintendo.listFriends.mock.calls.length).toBeGreaterThan(1), 5000);
  await server.stop();
  server = undefined;
  expect(most).toBe(1);
  expect(running).toBe(0);
});

it('backs up daily and keeps the newest seven', async () => {
  const backups = join(dir, 'backups');
  mkdirSync(backups);
  for (let day = 1; day <= 8; day++) writeFileSync(join(backups, `2020-01-0${day}.sqlite`), '');
  writeFileSync(join(backups, 'keep-me.txt'), '');
  server = await startServer(config, { slack, nintendo });
  const today = `${new Date().toISOString().slice(0, 10)}.sqlite`;
  await vi.waitFor(() => expect(readdirSync(backups).sort()).toEqual([
    '2020-01-03.sqlite', '2020-01-04.sqlite', '2020-01-05.sqlite', '2020-01-06.sqlite', '2020-01-07.sqlite', '2020-01-08.sqlite', today, 'keep-me.txt',
  ]));
});

it('accepts a request without waiting for the next tick, then ticks early', async () => {
  const w = world();
  const store = openStore(config.dbPath, createCipher(config.encryptionKey));
  store.saveSignIn(key('U1'), 'tok-U1');
  store.updateLink(key('U1'), { nsaId: 'n-U1', state: 'waiting', waitingSince: Date.now() });
  store.close();
  server = await startServer(config, { slack: w.slack, nintendo: w.nintendo, quickMs: 10 });
  await vi.waitFor(() => expect(w.nintendo.listRequests).toHaveBeenCalled());
  w.requests.push({ id: 'r1', nsaId: 'n-U1', createdAt: Date.now() });
  await vi.waitFor(() => expect(w.nintendo.accept).toHaveBeenCalled());
  await vi.waitFor(() => expect(w.nintendo.listFriends).toHaveBeenCalledTimes(2));
});
