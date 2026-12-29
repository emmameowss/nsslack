import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { raw } from 'hono/html';

const require = createRequire(import.meta.url);
const read = (path: string) => readFileSync(require.resolve(path), 'utf8');

export const assets: Record<string, { type: string; body: string | Uint8Array<ArrayBuffer> }> = {};

// Versioned so updates skip the browser cache.
export const assetUrl = (name: string) =>
  `/assets/${name}?v=${createHash('sha256').update(assets[name]!.body).digest('hex').slice(0, 8)}`;

// Registers a font's files and returns its CSS.
function font(family: 'dm-mono' | 'dm-sans', weight: number): string {
  return read(`@fontsource/${family}/${weight}.css`).replace(/url\(\.\/files\/(.+?)\)/g, (_, file: string) => {
    const body = new Uint8Array(readFileSync(require.resolve(`@fontsource/${family}/files/${file}`)));
    assets[file] = { type: 'font/woff2', body };
    return `url(${assetUrl(file)})`;
  });
}

const fontCss = `${font('dm-mono', 400)}
${font('dm-mono', 500)}
${font('dm-sans', 500)}
:root {
  --bs-font-monospace: 'DM Mono', ui-monospace, monospace;
  --bs-body-font-family: var(--bs-font-monospace);
  --bs-body-font-size: .9375rem;
}
h1, h2 { font-family: 'DM Sans', system-ui, sans-serif; }
strong { font-weight: 500; }
`;

// Colours from chattm; a few are adjusted for contrast.
const themeCss = `
:root, [data-bs-theme=light] {
  --bs-body-color: #1a1a1a; --bs-body-color-rgb: 26, 26, 26;
  --bs-body-bg: #eeede9; --bs-body-bg-rgb: 238, 237, 233;
  --bs-tertiary-bg: #f7f7f5; --bs-tertiary-bg-rgb: 247, 247, 245;
  --bs-secondary-color: #5f5f5f; --bs-secondary-rgb: 95, 95, 95;
  --bs-border-color: #d8d6d0; --bs-border-color-translucent: #d8d6d0;
  --bs-primary-rgb: 173, 69, 98;
  --bs-link-color-rgb: 173, 69, 98; --bs-link-hover-color-rgb: 150, 56, 81;
  --bs-danger-rgb: 168, 70, 70; --bs-form-invalid-color: #a84646; --bs-form-invalid-border-color: #a84646;
  --bs-info-text-emphasis: #ad4562; --bs-info-bg-subtle: #f3e3e6; --bs-info-border-subtle: #d8d6d0;
  --pink: #ad4562; --pink-hover: #963851; --on-pink: #ffffff;
  --danger: #a84646; --on-danger: #ffffff;
}
[data-bs-theme=dark] {
  --bs-body-color: #e8e8e8; --bs-body-color-rgb: 232, 232, 232;
  --bs-body-bg: #161616; --bs-body-bg-rgb: 22, 22, 22;
  --bs-tertiary-bg: #0e0e0e; --bs-tertiary-bg-rgb: 14, 14, 14;
  --bs-secondary-color: #a1a1a1; --bs-secondary-rgb: 161, 161, 161;
  --bs-border-color: #242424; --bs-border-color-translucent: #242424;
  --bs-primary-rgb: 245, 169, 184;
  --bs-link-color-rgb: 245, 169, 184; --bs-link-hover-color-rgb: 248, 194, 205;
  --bs-danger-rgb: 217, 122, 122; --bs-form-invalid-color: #d97a7a; --bs-form-invalid-border-color: #d97a7a;
  --bs-info-text-emphasis: #f5a9b8; --bs-info-bg-subtle: #312829; --bs-info-border-subtle: #242424;
  --pink: #f5a9b8; --pink-hover: #f8c2cd; --on-pink: #0e0e0e;
  --danger: #d97a7a; --on-danger: #0e0e0e;
}

.btn { --bs-btn-focus-box-shadow: 0 0 0 .25rem color-mix(in srgb, var(--pink) 35%, transparent); }
.btn-primary {
  --bs-btn-color: var(--on-pink); --bs-btn-bg: var(--pink); --bs-btn-border-color: var(--pink);
  --bs-btn-hover-color: var(--on-pink); --bs-btn-hover-bg: var(--pink-hover); --bs-btn-hover-border-color: var(--pink-hover);
  --bs-btn-active-color: var(--on-pink); --bs-btn-active-bg: var(--pink-hover); --bs-btn-active-border-color: var(--pink-hover);
}
.btn-outline-primary {
  --bs-btn-color: var(--pink); --bs-btn-border-color: var(--pink);
  --bs-btn-hover-color: var(--on-pink); --bs-btn-hover-bg: var(--pink); --bs-btn-hover-border-color: var(--pink);
  --bs-btn-active-color: var(--on-pink); --bs-btn-active-bg: var(--pink-hover); --bs-btn-active-border-color: var(--pink-hover);
}
.btn-outline-secondary {
  --bs-btn-color: var(--bs-secondary-color); --bs-btn-border-color: var(--bs-border-color);
  --bs-btn-hover-color: var(--pink); --bs-btn-hover-bg: transparent; --bs-btn-hover-border-color: var(--pink);
  --bs-btn-active-color: var(--pink); --bs-btn-active-bg: transparent; --bs-btn-active-border-color: var(--pink);
}
.btn-danger {
  --bs-btn-color: var(--on-danger); --bs-btn-bg: var(--danger); --bs-btn-border-color: var(--danger);
  --bs-btn-hover-color: var(--on-danger); --bs-btn-hover-bg: var(--danger); --bs-btn-hover-border-color: var(--bs-body-color);
  --bs-btn-active-color: var(--on-danger); --bs-btn-active-bg: var(--danger); --bs-btn-active-border-color: var(--bs-body-color);
}
.form-control { background-color: var(--bs-tertiary-bg); }
.form-check-input { background-color: var(--bs-tertiary-bg); border-color: var(--bs-secondary-color); }
.form-check-input:checked { background-color: var(--pink); border-color: var(--pink); }
.form-check-input:focus { border-color: var(--pink); box-shadow: 0 0 0 .25rem color-mix(in srgb, var(--pink) 20%, transparent); }
.form-control:focus {
  background-color: var(--bs-tertiary-bg); border-color: var(--pink);
  box-shadow: 0 0 0 .25rem color-mix(in srgb, var(--pink) 20%, transparent);
}
`;

const appCss = `${fontCss}${themeCss}
body { min-height: 100vh; display: flex; flex-direction: column; }
main.container { flex: 1; max-width: 34rem; }
.bi { width: 1em; height: 1em; vertical-align: -.125em; }
.game { display: grid; grid-template-columns: 3rem 1fr 11rem; gap: .75rem; align-items: center; }
.game-icon { flex: none; width: 3rem; height: 3rem; object-fit: cover; display: flex; align-items: center; justify-content: center; }
@media (max-width: 30rem) {
  .game { grid-template-columns: 3rem 1fr; }
  .game-emoji { grid-column: 2; }
}
.now { display: flex; gap: 1.25rem; align-items: center; }
.now .game-icon { width: 7rem; height: 7rem; font-size: 2.5rem; }
@media (max-width: 30rem) { .now .game-icon { width: 5rem; height: 5rem; } }
.dot { display: inline-block; width: .5rem; height: .5rem; margin-right: .5rem; border-radius: 50%; background: var(--bs-secondary-color); }
.dot-on { background: var(--pink); }
.avatar { width: 1.5em; height: 1.5em; }
.emoji { width: 1.4em; height: 1.4em; object-fit: contain; vertical-align: -.3em; }
.chart-day { display: grid; grid-template-columns: 3rem 1fr auto; gap: .5rem; padding: .15rem 0; }
.week-link { min-width: 2rem; }
.trends { display: grid; grid-template-columns: 1fr auto; gap: .5rem; }
.code { font-size: clamp(1.25rem, 6vw, 1.75rem); letter-spacing: .03em; user-select: all; }
`;

// Bootstrap has no automatic dark mode.
const themeJs = `
const dark = matchMedia('(prefers-color-scheme: dark)');
const apply = () => document.documentElement.setAttribute('data-bs-theme', dark.matches ? 'dark' : 'light');
dark.addEventListener('change', apply);
apply();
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
const check = async () => {
  if (document.hidden) return;
  try {
    const res = await fetch(location.pathname);
    if (!res.ok) return;
    const next = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById('live');
    if (next?.dataset.page !== live.dataset.page) location.reload();
    else if (next.innerHTML !== live.innerHTML) live.innerHTML = next.innerHTML;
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
let unsaved = false;
form.addEventListener('input', () => { unsaved = true; });
form.addEventListener('submit', () => { unsaved = false; });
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
    const added = [...next.querySelectorAll('.game')].filter((row) => !document.getElementById(row.querySelector('.form-control').id));
    form.querySelector('ul').append(...added);
    form.elements.show.value = next.querySelector('[name=show]').value;
    added[0]?.querySelector('.form-control').focus();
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
  'bootstrap.css': { type: 'text/css; charset=utf-8', body: read('bootstrap/dist/css/bootstrap.min.css') },
  'app.css': { type: 'text/css; charset=utf-8', body: appCss },
  'theme.js': { type: 'text/javascript; charset=utf-8', body: themeJs },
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
