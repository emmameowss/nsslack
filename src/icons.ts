import { createHash } from 'node:crypto';
import type { Icon, Store } from './types.js';

const RETRY_AFTER = 60 * 60_000;
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2_000_000;
const PER_RUN = 5;

/** Names saved art by where it came from. */
export const artId = (iconUrl: string) => createHash('sha256').update(iconUrl).digest('hex').slice(0, 32);

const isNintendo = (url: URL) =>
  url.protocol === 'https:' && !url.port && /\.nintendo\.(net|com)$/.test(url.hostname);

// Go by content: this gets served from our own site.
function imageType(body: Uint8Array): string | null {
  const start = Buffer.from(body.subarray(0, 12)).toString('latin1');
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('\x89PNG')) return 'image/png';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp';
  return null;
}

interface IconDeps {
  store: Pick<Store, 'gamesWithoutIcon' | 'saveIcon' | 'missingArt' | 'saveArt'>;
  fetchImpl?: typeof fetch;
  now: () => number;
}

/** Downloads missing game icons and edition art from Nintendo. */
export function createIconFetcher({ store, fetchImpl = fetch, now }: IconDeps) {
  const retryAt = new Map<string, number>();

  async function download(iconUrl: string): Promise<Icon> {
    const url = URL.parse(iconUrl);
    if (!url || !isNintendo(url)) throw new Error(`host not allowed: ${url?.hostname ?? 'none'}`);
    const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = new Uint8Array(await res.arrayBuffer());
    const type = imageType(body);
    if (!type || body.length > MAX_BYTES) throw new Error('not a usable image');
    return { type, body };
  }

  return async () => {
    const missing = [
      ...store.missingArt().map((art) => ({ ...art, save: store.saveArt })),
      ...store.gamesWithoutIcon().map((game) => ({ ...game, save: store.saveIcon })),
    ];
    const due = missing.filter(({ id }) => (retryAt.get(id) ?? 0) <= now()).slice(0, PER_RUN);
    await Promise.all(due.map(async ({ id, iconUrl, save }) => {
      try {
        save(id, await download(iconUrl));
        retryAt.delete(id);
      } catch (err) {
        retryAt.set(id, now() + RETRY_AFTER);
        console.error('Icon download failed:', (err as Error).message);
      }
    }));
  };
}
