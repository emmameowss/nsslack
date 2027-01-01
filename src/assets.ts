import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { raw } from 'hono/html';
import { styles } from './styles.js';

const require = createRequire(import.meta.url);
const read = (path: string) => readFileSync(require.resolve(path), 'utf8');

export const assets: Record<string, { type: string; body: string | Uint8Array<ArrayBuffer> }> = {};

// Versioned so updates skip the browser cache.
export const assetUrl = (name: string) =>
  `/assets/${name}?v=${createHash('sha256').update(assets[name]!.body).digest('hex').slice(0, 8)}`;

// Registers a font's files and returns its CSS.
function font(family: string, weight: number): string {
  return read(`@fontsource/${family}/${weight}.css`).replace(/url\(\.\/files\/(.+?)\)/g, (_, file: string) => {
    const body = new Uint8Array(readFileSync(require.resolve(`@fontsource/${family}/files/${file}`)));
    assets[file] = { type: 'font/woff2', body };
    return `url(${assetUrl(file)})`;
  });
}

// Closes the menu when you press Escape or click elsewhere.
const menuJs = `
const menu = document.querySelector('.menu');
document.addEventListener('click', (event) => { if (!menu.contains(event.target)) menu.open = false; });
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !menu.open) return;
  menu.open = false;
  menu.querySelector('summary').focus();
});
`;

// Adds the SW- and dashes, keeping the caret after the same digit.
const codeJs = `
const input = document.getElementById('code');
const format = (digits) => digits && 'SW-' + digits.match(/.{1,4}/g).join('-');
const digitsOf = (text) => text.replace(/[^0-9]/g, '').slice(0, 12);
input.addEventListener('input', () => {
  const caret = format(digitsOf(input.value.slice(0, input.selectionStart))).length;
  input.value = format(digitsOf(input.value));
  input.setSelectionRange(caret, caret);
});
`;

// Updates #live without a full reload.
const liveJs = `
const live = document.getElementById('live');
const firstTile = () => live.querySelector?.('[data-first]')?.dataset.first;
const check = async () => {
  if (document.hidden) return;
  try {
    const res = await fetch(location.pathname);
    if (!res.ok) return;
    const next = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById('live');
    if (next?.dataset.page !== live.dataset.page) location.reload();
    else if (next.innerHTML !== live.innerHTML) {
      const before = firstTile();
      live.innerHTML = next.innerHTML;
      live.classList?.toggle('changed', firstTile() !== before);
    }
  } catch {
    // Offline, so try again next time.
  }
};
setInterval(check, live.dataset.every * 1000);
document.addEventListener('visibilitychange', check);
`;

// Adds more games in place, so unsaved emojis aren't lost.
const gamesJs = `
const form = document.getElementById('games');
const bar = document.getElementById('savebar');
let unsaved = 'unsaved' in form.dataset;
bar.hidden = !unsaved;
form.addEventListener('input', () => { unsaved = true; bar.hidden = false; });
form.addEventListener('submit', () => { unsaved = false; });
const withColons = (text) => {
  const name = /^:?([\\p{L}\\p{M}\\p{N}_+'-]+(?:::skin-tone-[2-6])?):?$/u.exec(text);
  return name ? ':' + name[1] + ':' : text;
};
// Adds the colons as you type, keeping the caret before the last one.
function addColons(input) {
  const { value, selectionStart: caret } = input;
  // They typed the last colon themselves, so step over ours.
  const typedLast = value.endsWith('::') && caret === value.length - 1;
  const next = typedLast ? value.slice(0, -1) : withColons(value);
  if (next === value) return;
  input.value = next;
  const at = typedLast ? caret : Math.min(caret + (value.startsWith(':') ? 0 : 1), next.length - 1);
  input.setSelectionRange(at, at);
}
addEventListener('beforeunload', (event) => { if (unsaved) event.preventDefault(); });

form.addEventListener('click', async (event) => {
  const more = event.target.closest('#more');
  if (!more || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (more.ariaBusy) return;
  more.ariaBusy = 'true';
  try {
    const res = await fetch(more.href);
    const next = new DOMParser().parseFromString(await res.text(), 'text/html');
    const added = [...next.querySelectorAll('.game')].filter((row) => !document.getElementById(row.querySelector('.input').id));
    form.querySelector('ul').append(...added);
    form.elements.show.value = next.querySelector('[name=show]').value;
    added[0]?.querySelector('.input').focus();
    preview(added.map((row) => row.querySelector('.input')));
    const nextMore = next.getElementById('more');
    if (nextMore) more.replaceWith(nextMore);
    else more.remove();
  } catch {
    location.href = more.href;
  }
});

const list = document.getElementById('suggestions');
const nameOf = (input) => input.value.trim().toLowerCase().replace(/^:/, '').replace(/:.*$/, '');
const pictureBox = (input) => input.parentElement.querySelector('.preview');
const ask = async (params) => {
  const res = await fetch('/emojis?' + new URLSearchParams(params));
  if (!res.ok) throw new Error('emojis');
  const found = await res.json();
  document.getElementById('emoji-sign-in').hidden = !found.needsSignIn;
  return found;
};
function picture({ url, char }) {
  const el = document.createElement(url ? 'img' : 'span');
  if (url) Object.assign(el, { src: url, alt: '' });
  else el.textContent = char;
  el.className = 'emoji';
  return el;
}

// Shows each field's emoji, or a question mark if Slack doesn't have it.
async function preview(inputs) {
  const names = [...new Set(inputs.map(nameOf).filter(Boolean))].slice(0, 200);
  const found = await ask({ names: names.join(',') }).catch(() => null);
  if (!found) return;
  const byName = new Map(found.emojis.map((emoji) => [emoji.name, emoji]));
  for (const input of inputs) {
    const name = nameOf(input);
    const emoji = byName.get(name);
    const isMissing = names.includes(name) && !emoji && found.complete;
    pictureBox(input).replaceChildren(...(emoji ? [picture(emoji)] : isMissing ? ['?'] : []));
    pictureBox(input).title = isMissing ? "can't find that emoji in slack" : '';
  }
}

let field = null;
let active = -1;
let timer;
function close() {
  clearTimeout(timer);
  field?.setAttribute('aria-expanded', 'false');
  field?.removeAttribute('aria-activedescendant');
  field = null;
  active = -1;
  list.hidden = true;
}
function highlight(index) {
  active = index;
  [...list.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === index)));
  field.setAttribute('aria-activedescendant', list.children[index].id);
}
function pick(option) {
  const input = field;
  input.value = ':' + option.dataset.name + ':';
  close();
  preview([input]);
}
async function suggest(input) {
  const query = nameOf(input);
  const found = await ask({ q: query }).catch(() => null);
  // They may have typed more, or left.
  if (!found || field !== input || nameOf(input) !== query) return;
  active = -1;
  input.removeAttribute('aria-activedescendant');
  list.replaceChildren(...found.emojis.map((emoji, i) => {
    const option = document.createElement('li');
    Object.assign(option, { id: 'suggestion-' + i, role: 'option' });
    option.dataset.name = emoji.name;
    option.setAttribute('aria-selected', 'false');
    option.append(picture(emoji), emoji.name);
    return option;
  }));
  list.hidden = !found.emojis.length;
  input.setAttribute('aria-expanded', String(!list.hidden));
  input.parentElement.append(list);
}

let edited = false;
form.addEventListener('input', ({ target, inputType, isComposing }) => {
  if (!target.matches('[data-emoji]')) return;
  edited = true;
  close();
  if (inputType?.startsWith('delete')) {
    if (/^:+$/.test(target.value)) target.value = '';
  } else if (!isComposing) addColons(target);
  pictureBox(target).replaceChildren();
  if (!nameOf(target)) return;
  field = target;
  timer = setTimeout(suggest, 100, target);
});
form.addEventListener('keydown', (event) => {
  if (!field || list.hidden || event.isComposing) return;
  const count = list.children.length;
  if (event.key === 'ArrowDown') highlight((active + 1) % count);
  else if (event.key === 'ArrowUp') highlight(active <= 0 ? count - 1 : active - 1);
  else if (event.key === 'Enter' && active >= 0) pick(list.children[active]);
  else if (event.key === 'Escape') close();
  else return;
  event.preventDefault();
});
// Keeps the focus in the field.
form.addEventListener('mousedown', (event) => { if (event.target.closest('#suggestions')) event.preventDefault(); });
form.addEventListener('click', (event) => {
  const option = event.target.closest('[role=option]');
  if (option && field) pick(option);
});
form.addEventListener('focusin', ({ target }) => {
  if (!target.matches('[data-emoji]')) return;
  for (const [name, value] of [['role', 'combobox'], ['aria-autocomplete', 'list'], ['aria-controls', 'suggestions'], ['aria-expanded', 'false']]) target.setAttribute(name, value);
});
form.addEventListener('compositionend', ({ target }) => { if (target.matches('[data-emoji]')) addColons(target); });
form.addEventListener('focusout', ({ target }) => {
  close();
  if (!edited || !target.matches('[data-emoji]')) return;
  edited = false;
  target.value = withColons(target.value.trim());
  preview([target]);
});
preview([...form.querySelectorAll('[data-emoji]')]);
`;

// Tells the server which time zone to use. Reloads only if that worked, so it can't loop.
const historyJs = `
const wanted = 'tz=' + encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
const saved = () => document.cookie.split('; ').includes(wanted);
if (!saved()) {
  document.cookie = wanted + '; path=/; max-age=31536000; samesite=lax';
  if (saved()) location.reload();
}
`;

Object.assign(assets, {
  'app.css': { type: 'text/css; charset=utf-8', body: `${font('schibsted-grotesk', 400)}${font('schibsted-grotesk', 600)}${styles}` },
  'menu.js': { type: 'text/javascript; charset=utf-8', body: menuJs },
  'code.js': { type: 'text/javascript; charset=utf-8', body: codeJs },
  'live.js': { type: 'text/javascript; charset=utf-8', body: liveJs },
  'history.js': { type: 'text/javascript; charset=utf-8', body: historyJs },
  'games.js': { type: 'text/javascript; charset=utf-8', body: gamesJs },
});

const icons = new Map<string, string>();

export function icon(name: string) {
  let svg = icons.get(name);
  if (!svg) {
    svg = read(`bootstrap-icons/icons/${name}.svg`).replace('<svg ', '<svg aria-hidden="true" ');
    icons.set(name, svg);
  }
  return raw(svg);
}
