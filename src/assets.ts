import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { raw } from 'hono/html';

const require = createRequire(import.meta.url);
const read = (path: string) => readFileSync(require.resolve(path), 'utf8');

const appCss = `
body { min-height: 100vh; display: flex; flex-direction: column; }
main.container { flex: 1; max-width: 34rem; }
.bi { width: 1em; height: 1em; vertical-align: -.125em; }
.code { font-size: clamp(1.25rem, 6vw, 1.75rem); letter-spacing: .03em; user-select: all; }
`;

// Bootstrap has no automatic dark mode.
const themeJs = `
const dark = matchMedia('(prefers-color-scheme: dark)');
const apply = () => document.documentElement.setAttribute('data-bs-theme', dark.matches ? 'dark' : 'light');
dark.addEventListener('change', apply);
apply();
`;

export const assets: Record<string, { type: string; body: string }> = {
  'bootstrap.css': { type: 'text/css; charset=utf-8', body: read('bootstrap/dist/css/bootstrap.min.css') },
  'app.css': { type: 'text/css; charset=utf-8', body: appCss },
  'theme.js': { type: 'text/javascript; charset=utf-8', body: themeJs },
};

// Versioned so updates skip the browser cache.
export const assetUrl = (name: string) =>
  `/assets/${name}?v=${createHash('sha256').update(assets[name]!.body).digest('hex').slice(0, 8)}`;

const icons = new Map<string, string>();

export function icon(name: string) {
  let svg = icons.get(name);
  if (!svg) {
    svg = read(`bootstrap-icons/icons/${name}.svg`).replace('<svg ', '<svg aria-hidden="true" ');
    icons.set(name, svg);
  }
  return raw(svg);
}
