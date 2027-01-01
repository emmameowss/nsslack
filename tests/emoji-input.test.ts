import { expect, it } from 'vitest';
import { assets } from '../src/assets.js';

function leave(value: string): string {
  const listeners: Record<string, (event: unknown) => void> = {};
  const form = { dataset: {}, querySelectorAll: () => [], addEventListener: (name: string, listener: () => void) => void (listeners[name] = listener) };
  const input = { value, matches: () => true };
  new Function('document', 'addEventListener', 'fetch', String(assets['games.js']!.body))({ getElementById: (id: string) => (id === 'games' ? form : {}) }, () => {}, async () => ({ ok: false }));
  listeners.change?.({ target: input });
  return input.value;
}

it.each([
  ['mushroom', ':mushroom:'],
  [' mushroom ', ':mushroom:'],
  [':mushroom', ':mushroom:'],
  ['mushroom:', ':mushroom:'],
  [':mushroom:', ':mushroom:'],
  ['きのこ', ':きのこ:'],
  ['+1::skin-tone-3', ':+1::skin-tone-3:'],
  ['', ''],
  ['🍄', '🍄'],
  ['two words', 'two words'],
])('%s becomes %s', (typed, shown) => expect(leave(typed)).toBe(shown));
