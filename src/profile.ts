import { allTimeOf, groupByGame, toViews, type Zone } from './history.js';
import type { Game, HistoryData, Link } from './types.js';

export const MAX_BIO = 160;
const MAX_GAMES = 5;

/** No exact times, as strangers can see this. */
export interface Profile {
  mostPlayed: { game: Game; together: boolean; allTime: number; sinceRecording: boolean }[];
  /** Newest first. Dates are like 2027-01-15. */
  recent: { game: Game; together: boolean; date: string }[];
}

/** One line, without invisible characters. Keeps the ones that join emojis. */
export const cleanBio = (text: string) =>
  text.replace(/[\s\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069]+/gu, ' ').trim();

export const hasProfile = ({ showPlaying, showHistory }: Link) => showPlaying || showHistory;

/** The game's ID, if they share it. */
export function playingNow(link: Link, hidden: Set<string>, now: number): string | null {
  const shown = link.showPlaying && link.state === 'connected' && (link.lastExpiresAt ?? 0) > now;
  return shown && link.lastGameId && !hidden.has(link.lastGameId) ? link.lastGameId : null;
}

export function buildProfile(
  data: HistoryData, { now, zone, viewer }: { now: number; zone: Zone; viewer: HistoryData | null },
): Profile {
  const theirs = new Set(viewer?.sessions.map((s) => s.gameId));
  const games = [...groupByGame(toViews(data, now))].map(([id, played]) => ({
    shown: { game: played[0]!.game, together: theirs.has(id) },
    endedAt: Math.max(...played.map((s) => s.endedAt)),
    ...allTimeOf(played, data.totals.get(id)),
  }));
  return {
    mostPlayed: games.toSorted((a, b) => b.allTime - a.allTime).slice(0, MAX_GAMES)
      .map(({ shown, allTime, sinceRecording }) => ({ ...shown, allTime, sinceRecording })),
    recent: games.toSorted((a, b) => b.endedAt - a.endedAt).slice(0, MAX_GAMES)
      .map(({ shown, endedAt }) => ({ ...shown, date: zone.dateOf(endedAt) })),
  };
}
