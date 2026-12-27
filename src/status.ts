import type { Presence, SlackStatus } from './types.js';

export const EMOJI = ':video_game:';
export const STATUS_TTL_MS = 10 * 60_000;
export const RENEW_UNDER_MS = 5 * 60_000;
const MAX_LENGTH = 100;

export type Plan = { kind: 'none' } | { kind: 'clear' } | { kind: 'set'; text: string };

export function statusText(game: string): string {
  const text = `Playing ${game}`;
  if (text.length <= MAX_LENGTH) return text;
  let cut = '';
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (cut.length + segment.length > MAX_LENGTH - 1) break;
    cut += segment;
  }
  return `${cut}…`;
}

export function planUpdate(
  presence: Presence, last: { requested: string | null; expiresAt: number | null }, now: number,
): Plan {
  if (!presence.playing) return { kind: last.requested ? 'clear' : 'none' };
  const text = statusText(presence.game);
  const fresh = (last.expiresAt ?? 0) - now >= RENEW_UNDER_MS;
  return text === last.requested && fresh ? { kind: 'none' } : { kind: 'set', text };
}

/** Only over an empty status or our own. */
export function mayWrite(current: SlackStatus, last: SlackStatus | null): boolean {
  if (!current.text && !current.emoji) return true;
  return last !== null && current.text === last.text && current.emoji === last.emoji;
}
