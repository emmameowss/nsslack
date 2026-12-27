import { expect, it } from 'vitest';
import { assets } from '../src/assets.js';

// `|` marks the caret.
function type(text: string): string {
  let onInput = () => {};
  const input = {
    value: text.replace('|', ''),
    selectionStart: text.includes('|') ? text.indexOf('|') : text.length,
    addEventListener: (_: string, listener: () => void) => void (onInput = listener),
    setSelectionRange(at: number) {
      this.selectionStart = at;
    },
  };
  new Function('document', String(assets['code.js']!.body))({ getElementById: () => input });
  onInput();
  return `${input.value.slice(0, input.selectionStart)}|${input.value.slice(input.selectionStart)}`;
}

it.each([
  ['1', 'SW-1|'],
  ['SW-1234', 'SW-1234|'],
  ['SW-12345', 'SW-1234-5|'],
  ['123456789012', 'SW-1234-5678-9012|'],
  ['sw 1234 5678 9012', 'SW-1234-5678-9012|'],
  ['SW-1234-5678-90123', 'SW-1234-5678-9012|'],
  ['SW-1234-', 'SW-1234|'],
  ['SW-', '|'],
  ['SW-129|34-5678', 'SW-129|3-4567-8'],
])('%s becomes %s', (typed, shown) => expect(type(typed)).toBe(shown));
