import { expect, it, vi } from 'vitest';
import { assets } from '../src/assets.js';

async function check(next: string | null, o: { page?: string; ok?: boolean; hidden?: boolean; offline?: boolean } = {}) {
  const live = { innerHTML: 'old', dataset: { page: 'account', every: '3' } };
  const reload = vi.fn();
  const fetch = vi.fn(async () => {
    if (o.offline) throw new TypeError('offline');
    return { ok: o.ok ?? true, text: async () => '' };
  });
  const document = { hidden: o.hidden ?? false, getElementById: () => live, addEventListener: vi.fn() };
  class DOMParser {
    parseFromString = () => ({ getElementById: () => (next === null ? null : { innerHTML: next, dataset: { page: o.page ?? 'account' } }) });
  }
  let tick = async () => {};
  new Function('document', 'fetch', 'DOMParser', 'location', 'setInterval', String(assets['live.js']!.body))(
    document, fetch, DOMParser, { reload }, (work: typeof tick) => void (tick = work),
  );
  await tick();
  return { shown: live.innerHTML, reloaded: reload.mock.calls.length > 0, fetched: fetch.mock.calls.length > 0 };
}

it('shows what changed', async () => expect(await check('new')).toMatchObject({ shown: 'new', reloaded: false }));
it('reloads once signed out or unlinked', async () => expect((await check(null)).reloaded).toBe(true));
it('reloads when the next step is ready', async () => expect((await check('new', { page: 'waiting' })).reloaded).toBe(true));
it('waits while the tab is hidden', async () => expect((await check('new', { hidden: true })).fetched).toBe(false));
it.each([{ ok: false }, { offline: true }])('keeps the page through %o', async (o) => {
  expect(await check(null, o)).toMatchObject({ shown: 'old', reloaded: false });
});
