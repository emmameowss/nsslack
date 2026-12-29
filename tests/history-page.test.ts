import { expect, it, vi } from 'vitest';
import { assets } from '../src/assets.js';

function run(cookie: string, blocked = false) {
  let jar = cookie;
  const reload = vi.fn();
  const document = { get cookie() { return jar; }, set cookie(value: string) { if (!blocked) jar = value.split(';')[0]!; } };
  const intl = { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: 'Europe/Paris' }) }) };
  new Function('document', 'location', 'Intl', String(assets['history.js']!.body))(document, { reload }, intl);
  return { jar, reloads: reload.mock.calls.length };
}

it('saves the zone and reloads once', () => expect(run('')).toEqual({ jar: 'tz=Europe%2FParis', reloads: 1 }));
it('does nothing once saved', () => expect(run('a=b; tz=Europe%2FParis').reloads).toBe(0));
it('does not reload forever without cookies', () => expect(run('', true).reloads).toBe(0));
