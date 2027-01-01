import { expect, it } from 'vitest';
import { assets } from '../src/assets.js';

// `|` marks the caret.
function edit(text: string, { inputType = 'insertText', isComposing = false, leave = false } = {}): string {
  const listeners: [name: string, listener: (event: unknown) => void][] = [];
  const form = {
    dataset: {}, querySelectorAll: () => [],
    addEventListener: (name: string, listener: () => void) => void listeners.push([name, listener]),
  };
  const input = {
    value: text.replace('|', ''),
    selectionStart: text.includes('|') ? text.indexOf('|') : text.length,
    matches: () => true, setAttribute() {}, removeAttribute() {},
    setSelectionRange(at: number) { this.selectionStart = at; },
    parentElement: { querySelector: () => ({ replaceChildren() {} }) },
  };
  const fire = (name: string) => listeners.filter((l) => l[0] === name).forEach((l) => l[1]({ target: input, inputType, isComposing }));
  new Function('document', 'addEventListener', 'fetch', 'setTimeout', String(assets['games.js']!.body))(
    { getElementById: (id: string) => (id === 'games' ? form : {}) }, () => {}, async () => ({ ok: false }), () => 0,
  );
  fire('input');
  if (leave) {
    fire('focusout');
    return input.value;
  }
  return `${input.value.slice(0, input.selectionStart)}|${input.value.slice(input.selectionStart)}`;
}

it.each([
  ['m', ':m|:'],
  ['wonder', ':wonder|:'],
  [':w', ':w|:'],
  [':wo|:', ':wo|:'],
  ['won|der', ':won|der:'],
  [':mushroom:', ':mushroom:|'],
  [':mushroom:|:', ':mushroom:|'],
  [':+1::|', ':+1::|'],
  [':+1::skin-tone-3', ':+1::skin-tone-3|:'],
  [':', ':|'],
  ['🍄', '🍄|'],
  ['two words', 'two words|'],
])('typing %s shows %s', (typed, shown) => expect(edit(typed)).toBe(shown));

it.each([
  [':mushroo|:', ':mushroo|:'],
  [':mushroom|', ':mushroom|'],
])('deleting to %s leaves %s', (typed, shown) => expect(edit(typed, { inputType: 'deleteContentBackward' })).toBe(shown));

it('empties the field when only colons are left', () =>
  expect(edit(':|:', { inputType: 'deleteContentBackward', leave: true })).toBe(''));

it('waits for an input method to finish', () => expect(edit('きの', { isComposing: true })).toBe('きの|'));

it.each([
  [' mushroom ', ':mushroom:'],
  ['', ''],
  ['two words', 'two words'],
])('leaving %s shows %s', (typed, shown) => expect(edit(typed, { leave: true })).toBe(shown));
