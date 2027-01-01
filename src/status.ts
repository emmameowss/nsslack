import type { SlackStatus } from './types.js';

export const EMOJI = ':video_game:';
export const STATUS_TTL_MS = 10 * 60_000;
export const RENEW_UNDER_MS = 5 * 60_000;
export const PREFIX = 'Playing ';
const GAME = '{game}';
export const WORDING = `${PREFIX}${GAME}`;
export const MAX_WORDING = 60;
const MAX_LENGTH = 100;

export type Plan = { kind: 'none' } | { kind: 'clear' } | { kind: 'set'; text: string };

/** Shortens the game's name if it's too long. */
export function statusText(game: string, wording = WORDING): string {
  const room = MAX_LENGTH - wording.replace(GAME, '').length;
  let name = game;
  if (game.length > room) {
    name = '';
    for (const { segment } of new Intl.Segmenter().segment(game)) {
      if (name.length + segment.length > room - 1) break;
      name += segment;
    }
    name += '…';
  }
  return wording.replace(GAME, () => name);
}

/** Null if it's empty or the usual one. Undefined if it can't be used. */
export function cleanWording(input: string): string | null | undefined {
  const text = input.replace(/\s+/g, ' ').trim().replace(/\{ ?game ?\}/gi, GAME);
  if (!text || text === WORDING) return null;
  return text.length <= MAX_WORDING && text.split(GAME).length === 2 ? text : undefined;
}

export function planUpdate(
  presence: { playing: true; game: string } | { playing: false }, emoji: string,
  last: { requested: string | null; emoji: string | null; expiresAt: number | null; saved: boolean }, now: number,
  wording?: string,
): Plan {
  if (!presence.playing) return { kind: last.requested || last.saved ? 'clear' : 'none' };
  const text = statusText(presence.game, wording);
  const fresh = (last.expiresAt ?? 0) - now >= RENEW_UNDER_MS;
  const same = text === last.requested && emoji === (last.emoji ?? EMOJI);
  return same && fresh ? { kind: 'none' } : { kind: 'set', text };
}

export const isEmpty = ({ text, emoji }: SlackStatus) => !text && !emoji;

/** Slack rewrites symbols and emojis, so compare only letters and numbers. */
const plain = (text: string) => text.replace(/&(amp|lt|gt);|:[\w+-]+:|[^\p{L}\p{N}]/gu, '');

/** The one we last set. If a reply got lost, the one we tried to set, or any with the usual wording. */
export function isOurs(
  current: SlackStatus, last: Pick<SlackStatus, 'text' | 'emoji'> | null, theirEmojis: string[] = [],
  tried: string | null = null,
): boolean {
  if (current.text === last?.text && current.emoji === last.emoji) return true;
  if (![EMOJI, ...theirEmojis].includes(current.emoji)) return false;
  return current.text.startsWith(PREFIX) || (tried !== null && plain(current.text) === plain(tried));
}

/** Returns a Slack emoji name like :mushroom:. */
export function normalizeEmoji(input: string): string | null {
  const name = input.trim().toLowerCase();
  const match = /^:?([\p{L}\p{M}\p{N}_+'-]{1,100})(?::(:skin-tone-[2-6]:)?)?$/u.exec(name);
  return match ? `:${match[1]}:${match[2] ?? ''}` : null;
}
