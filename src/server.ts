import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createCipher } from './crypto.js';
import { createIconFetcher } from './icons.js';
import { createLinks, createLock } from './links.js';
import { createNintendoApi } from './nintendo.js';
import { createSlackApi } from './slack.js';
import { openStore } from './store.js';
import type { Config, NintendoApi, SlackApi, Store } from './types.js';
import { createWeb } from './web.js';
import { createWorker } from './worker.js';

const KEEP_BACKUPS = 7;

interface Overrides {
  slack?: SlackApi;
  nintendo?: NintendoApi;
  tickMs?: number;
  quickMs?: number;
}

async function backupDaily(store: Store, dbPath: string) {
  const dir = join(dirname(dbPath), 'backups');
  const target = join(dir, `${new Date().toISOString().slice(0, 10)}.sqlite`);
  if (existsSync(target)) return;
  mkdirSync(dir, { recursive: true });
  await store.backup(`${target}.tmp`);
  renameSync(`${target}.tmp`, target);
  const old = readdirSync(dir).filter((name) => /^\d{4}-\d{2}-\d{2}\.sqlite$/.test(name)).sort().slice(0, -KEEP_BACKUPS);
  for (const name of old) rmSync(join(dir, name));
}

async function sendAlert(url: string | null, message: string) {
  console.log(message);
  if (!url) return;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: message }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Webhook: HTTP ${res.status}`);
}

export async function startServer(config: Config, overrides: Overrides = {}) {
  const { tickMs = 60_000, quickMs = 10_000 } = overrides;
  const store = openStore(config.dbPath, createCipher(config.encryptionKey));
  const slack = overrides.slack ?? createSlackApi(config);
  const nintendo = overrides.nintendo ?? createNintendoApi(store);
  const lock = createLock();
  const now = Date.now;
  const links = createLinks({ store, slack, nintendo, lock, now });
  const worker = createWorker({
    store, slack, nintendo, links, lock, now, alert: (message) => sendAlert(config.alertWebhookUrl, message),
  });

  const fetchIcons = createIconFetcher({ store, now });

  const http = serve({ fetch: createWeb({ config, store, slack, nintendo, links, worker }).fetch, port: config.port });
  await once(http, 'listening');
  const { port } = http.address() as AddressInfo;
  console.log(`Listening on port ${port}`);

  const stopping = new AbortController();
  const loop = (async () => {
    while (!stopping.signal.aborted) {
      const start = now();
      for (const job of [() => worker.tick(), fetchIcons, () => backupDaily(store, config.dbPath)]) {
        await job().catch((err: Error) => console.error('Background job failed:', err.name));
      }
      // Until then, look for friend requests. Tick early if one is accepted.
      const next = start + tickMs;
      do {
        await sleep(Math.max(0, Math.min(quickMs, next - now())), undefined, { signal: stopping.signal }).catch(() => {});
      } while (!stopping.signal.aborted && now() < next && !(await worker.checkRequests().catch(() => false)));
    }
  })();

  return {
    port,
    async stop() {
      stopping.abort();
      const closed = once(http, 'close');
      http.close();
      if ('closeIdleConnections' in http) http.closeIdleConnections();
      await Promise.all([closed, loop]);
      store.close();
    },
  };
}
