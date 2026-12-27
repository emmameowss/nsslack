import type { SlackStatus } from './types.js';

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
  presence: { playing: true; game: string } | { playing: false }, emoji: string,
  last: { requested: string | null; emoji: string | null; expiresAt: number | null; saved: boolean }, now: number,
): Plan {
  if (!presence.playing) return { kind: last.requested || last.saved ? 'clear' : 'none' };
  const text = statusText(presence.game);
  const fresh = (last.expiresAt ?? 0) - now >= RENEW_UNDER_MS;
  const same = text === last.requested && emoji === (last.emoji ?? EMOJI);
  return same && fresh ? { kind: 'none' } : { kind: 'set', text };
}

export const isEmpty = ({ text, emoji }: SlackStatus) => !text && !emoji;

/** The one we last set, or any game status if a reply got lost. */
export function isOurs(
  current: SlackStatus, last: Pick<SlackStatus, 'text' | 'emoji'> | null, theirEmojis: string[] = [],
): boolean {
  if (current.text === last?.text && current.emoji === last.emoji) return true;
  return [EMOJI, ...theirEmojis].includes(current.emoji) && current.text.startsWith(PREFIX) && current.expiresAt !== null;
}

/** Returns a Slack emoji name like :mushroom:. */
export function normalizeEmoji(input: string): string | null {
  const name = input.trim().toLowerCase();
  const match = /^:?([\p{L}\p{M}\p{N}_+'-]{1,100})(?::(:skin-tone-[2-6]:)?)?$/u.exec(name);
  return match ? `:${match[1]}:${match[2] ?? ''}` : null;
}
