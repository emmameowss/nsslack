import { beforeEach, expect, it, vi } from 'vitest';
import { artId, createIconFetcher } from '../src/icons.js';
import { world } from './fakes.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]);
const URL_ = 'https://atum-img-lp1.cdn.nintendo.net/i/c/a_256';
let w: ReturnType<typeof world>;
let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
let run: () => Promise<void>;
beforeEach(() => {
  w = world();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchImpl = vi.fn<typeof fetch>(async () => new Response(PNG));
  run = createIconFetcher({ store: w.store, fetchImpl, now: () => w.clock.now });
});

it('saves an icon once', async () => {
  w.store.saveGame({ id: 'g1', name: 'Smash', iconUrl: URL_ }, 1);
  await run();
  await run();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(w.store.getIcon('g1')).toEqual({ type: 'image/png', body: PNG });
});
it.each(['http://a.nintendo.net/x', 'https://evil.example/x', 'https://evilnintendo.net/x', 'https://127.0.0.1/', 'junk'])(
  'never fetches %s', async (iconUrl) => {
    w.store.saveGame({ id: 'g1', name: 'Smash', iconUrl }, 1);
    await run();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
it('rejects things that are not images, and retries after an hour', async () => {
  w.store.saveGame({ id: 'g1', name: 'Smash', iconUrl: URL_ }, 1);
  fetchImpl.mockResolvedValueOnce(new Response('<svg onload=alert(1)>'));
  await run();
  await run();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(w.store.getIcon('g1')).toBeNull();
  w.clock.now += 60 * 60_000;
  await run();
  expect(w.store.getIcon('g1')).not.toBeNull();
});
it("saves the live edition's art apart from the game's icon", async () => {
  const edition = `${URL_}_s2`;
  w.add('U1', { lastGameId: 'g1', lastGameIconUrl: edition });
  w.add('U2', { lastGameId: 'g1', lastGameIconUrl: edition });
  expect(w.store.hasArt(artId(edition))).toBe(false);
  await run();
  await run();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(w.store.hasArt(artId(edition))).toBe(true);
  expect(w.store.getArt(artId(edition))).toEqual({ type: 'image/png', body: PNG });
  expect(w.store.getIcon('g1')).toBeNull();
});
