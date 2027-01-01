import { createHash, randomBytes } from 'node:crypto';
import { allTimeOf, groupByGame, toViews } from './history.js';
import { shownStatus } from './pages.js';
import type { Game, Link, Store } from './types.js';

export type ApiStore = Pick<Store, 'getEmojis' | 'getHidden' | 'getGame' | 'getHistory'>;

export const createApiKey = () => `nss_${randomBytes(32).toString('base64url')}`;
/** Keys are random, so a plain hash is enough. */
export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

const MINUTE = 60_000;
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const gameOf = ({ id, name, hasIcon }: Game, baseUrl: string) => ({
  id, name, iconUrl: hasIcon ? new URL(`/games/${encodeURIComponent(id)}/icon`, baseUrl).href : null,
});

/** Everything but the Slack token. Fields are listed so new ones aren't exposed by accident. */
export function accountJson(link: Link, store: ApiStore, { now, baseUrl }: { now: number; baseUrl: string }) {
  const emojis = store.getEmojis(link);
  const hidden = store.getHidden(link);
  const status = shownStatus(link, now);
  const playing = status && link.lastGameId ? store.getGame(link.lastGameId) : null;
  return {
    slack: {
      teamId: link.teamId,
      userId: link.userId,
      name: link.slackName,
      avatarUrl: link.slackAvatarUrl,
      status: status === null ? null : {
        text: status, emoji: link.lastRequestedEmoji, emojiUrl: link.lastEmojiUrl, expiresAt: iso(link.lastExpiresAt),
      },
      savedStatus: link.savedText === null ? null : {
        text: link.savedText, emoji: link.savedEmoji, expiresAt: iso(link.savedExpiresAt),
      },
    },
    switch: {
      state: link.state,
      accountId: link.nsaId,
      nickname: link.nickname,
      friendCodeLast4: link.codeLast4,
      waitingSince: iso(link.waitingSince),
    },
    profile: { bio: link.bio, showPlaying: link.showPlaying, showHistory: link.showHistory, isPublic: link.isPublic },
    status: { wording: link.wording, defaultEmoji: link.defaultEmoji, defaultEmojiRejected: link.defaultEmojiRejected, changedAt: iso(link.lastStatusAt) },
    playing: playing && gameOf(playing, baseUrl),
    gameSettings: [...new Set([...emojis.keys(), ...hidden])].map((id) => ({
      game: gameOf(store.getGame(id) ?? { id, name: '', hasIcon: false }, baseUrl),
      emoji: emojis.get(id)?.emoji ?? null,
      emojiRejected: emojis.get(id)?.rejected ?? false,
      hidden: hidden.has(id),
    })),
  };
}

/** Includes hidden games, as only the owner sees this. */
export function historyJson(link: Link, store: ApiStore, { now, baseUrl }: { now: number; baseUrl: string }) {
  const data = store.getHistory(link, 'owner');
  const sessions = toViews(data, now);
  const byGame = groupByGame(sessions);
  return {
    games: [...new Set([...byGame.keys(), ...data.totals.keys()])].map((id) => {
      const played = byGame.get(id) ?? [];
      const total = data.totals.get(id);
      const { allTime, sinceRecording } = allTimeOf(played, total);
      return {
        game: gameOf(played[0]?.game ?? store.getGame(id) ?? { id, name: '', hasIcon: false }, baseUrl),
        minutes: Math.floor(allTime / MINUTE),
        sinceRecording,
        firstPlayedAt: iso(total?.firstPlayedAt ?? null),
      };
    }).sort((a, b) => b.minutes - a.minutes),
    sessions: sessions.map((s) => ({
      gameId: s.game.id,
      startedAt: iso(s.startedAt),
      endedAt: s.running ? null : iso(s.endedAt),
      minutes: Math.floor((s.endedAt - s.startedAt) / MINUTE),
      approximate: s.approximate,
    })).reverse(),
  };
}
