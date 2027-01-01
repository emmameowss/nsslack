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
// Adds the colons when you leave the field.
form.addEventListener('change', ({ target }) => {
  if (!target.matches('.input')) return;
  const name = /^:?([\\p{L}\\p{M}\\p{N}_+'-]+(?:::skin-tone-[2-6])?):?$/u.exec(target.value.trim());
  if (name) target.value = ':' + name[1] + ':';
});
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
    const nextMore = next.getElementById('more');
    if (nextMore) more.replaceWith(nextMore);
    else more.remove();
  } catch {
    location.href = more.href;
  }
});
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
