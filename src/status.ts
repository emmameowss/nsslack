import type { Presence, SlackStatus } from './types.js';

export const EMOJI = ':video_game:';
export const STATUS_TTL_MS = 10 * 60_000;
export const RENEW_UNDER_MS = 5 * 60_000;
const PREFIX = 'Playing ';
const MAX_LENGTH = 100;

export type Plan = { kind: 'none' } | { kind: 'clear' } | { kind: 'set'; text: string };

export function statusText(game: string): string {
  const text = `${PREFIX}${game}`;
  if (text.length <= MAX_LENGTH) return text;
  let cut = '';
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (cut.length + segment.length > MAX_LENGTH - 1) break;
    cut += segment;
  }
  return `${cut}…`;
}

export function planUpdate(
  presence: Presence, last: { requested: string | null; expiresAt: number | null; saved: boolean }, now: number,
): Plan {
  if (!presence.playing) return { kind: last.requested || last.saved ? 'clear' : 'none' };
  const text = statusText(presence.game);
  const fresh = (last.expiresAt ?? 0) - now >= RENEW_UNDER_MS;
  return text === last.requested && fresh ? { kind: 'none' } : { kind: 'set', text };
}

export const isEmpty = ({ text, emoji }: SlackStatus) => !text && !emoji;

/** The one we last set, or any game status if a reply got lost. */
export function isOurs(current: SlackStatus, last: Pick<SlackStatus, 'text' | 'emoji'> | null): boolean {
  if (current.emoji !== EMOJI) return false;
  return current.text === last?.text || (current.text.startsWith(PREFIX) && current.expiresAt !== null);
}
