import { html } from 'hono/html';
import type { Zone } from './history.js';
import { dateText, zoneUrl } from './history-page.js';
import { note, type Html } from './pages.js';
import type { ApiKeyInfo } from './types.js';

interface ApiView {
  baseUrl: string;
  /** Null if they don't have one. */
  info: ApiKeyInfo | null;
  zone: Zone;
  /** False if times are in UTC. */
  zoneKnown: boolean;
  /** Only right after making it. */
  newKey?: string;
  deleted?: boolean;
}

export function apiPage({ baseUrl, info, zone, zoneKnown, newKey, deleted }: ApiView): Html {
  const url = (path: string) => new URL(path, baseUrl).href;
  const when = (ms: number) =>
    `${dateText(zone.dateOf(ms), { day: 'numeric', month: 'short', year: 'numeric' })}, ${zone.timeOf(ms)}${zoneKnown ? '' : ' utc'}`;
  return html`
    ${deleted ? note(html`your api key is deleted. anything using it has stopped working`) : ''}
    <div class="stack">
      <h1>api</h1>
      <p>read your own nsslack data from your code. it can't change anything.</p>
      ${newKey
        ? html`<h2>your new key</h2>
          <p class="key"><code>${newKey}</code></p>
          <p>copy it now, you won't see it again. anyone with it can read your account and history, so keep it secret.</p>`
        : info
          ? html`<p>you have an api key. if you lost it, or it was used when you didn't expect, replace it.</p>
            <dl class="facts">
              <dt>made</dt><dd>${when(info.createdAt)}</dd>
              <dt>last used</dt><dd>${info.lastUsedAt === null ? 'never' : when(info.lastUsedAt)}</dd>
            </dl>`
          : html`<form method="post" action="/api/key"><button class="btn">make an api key</button></form>`}
    </div>
    <div class="part stack">
      <h2>how to use it</h2>
      <p>send your key in the <code>Authorization</code> header:</p>
      <pre><code>curl -H "Authorization: Bearer YOUR_KEY" ${url('/api/me')}</code></pre>
      <dl class="facts">
        <dt><code>/api/me</code></dt><dd>account, status and settings</dd>
        <dt><code>/api/me/history</code></dt><dd>play times and sessions</dd>
      </dl>
      <p class="small quiet">up to 60 requests a minute. games update about once a minute, so checking more often won't help.</p>
    </div>
    ${info || newKey
      ? html`<details class="part">
          <summary class="danger">replace or delete key</summary>
          <div class="stack">
            <p>your current key stops working straight away.</p>
            <form method="post" action="/api/key"><button class="btn second">replace key</button></form>
            <form method="post" action="/api/key/delete"><button class="btn delete">delete key</button></form>
          </div>
        </details>`
      : ''}
    ${info && !newKey && !zoneKnown ? html`<script src="${zoneUrl}"></script>` : ''}`;
}
