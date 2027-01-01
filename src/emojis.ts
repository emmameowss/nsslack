import { setTimeout as sleep } from 'node:timers/promises';
import { SlackMissingScope } from './slack.js';
import { standardEmojis } from './standard-emojis.js';
import type { Link, SlackApi, UserKey } from './types.js';

const REFRESH_MS = 60 * 60_000;
const RETRY_MS = 60_000;
const WAIT_MS = 3000;
const MAX_FOUND = 8;
const MAX_NAMES = 200;

const idOf = ({ teamId, userId }: UserKey) => `${teamId}.${userId}`;

/** Has a picture or a character. */
export interface EmojiInfo {
  name: string;
  url?: string;
  char?: string;
}

export interface EmojiResults {
  emojis: EmojiInfo[];
  /** False if Slack's custom ones are missing. */
  complete: boolean;
  /** They signed in before we asked Slack for emojis. */
  needsSignIn: boolean;
}

const standard = new Map(standardEmojis.trim().split('\n').flatMap((line): [string, EmojiInfo][] => {
  const [char, ...names] = line.split(' ');
  return names.map((name) => [name, { name, char: char! }]);
}));

/** Slack gives a URL, or `alias:` and another name. */
function resolve(raw: Map<string, string>): Map<string, EmojiInfo> {
  const all = new Map(standard);
  for (const name of raw.keys()) {
    let target = name;
    for (let i = 0; i < 5 && raw.get(target)?.startsWith('alias:'); i++) target = raw.get(target)!.slice('alias:'.length);
    const url = raw.get(target);
    const char = standard.get(target)?.char;
    if (url && !url.startsWith('alias:')) all.set(name, { name, url });
    else if (char) all.set(name, { name, char });
  }
  return all;
}

/** Best first: the whole name, its start, the start of a word, then anywhere. */
function rank(name: string, query: string): number {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  const at = name.indexOf(query);
  if (at < 0) return -1;
  return name.includes(`_${query}`) || name.includes(`-${query}`) ? 2 : 3;
}

/** The workspace's emojis, shared by everyone in it. */
export function createEmojis(slack: Pick<SlackApi, 'listEmojis'>, now: () => number) {
  let all = standard;
  let fetchedAt: number | null = null;
  const fetching = new Map<string, Promise<void>>();
  const failed = new Map<string, { at: number; needsSignIn: boolean }>();

  async function refresh(link: Link) {
    const id = idOf(link);
    try {
      all = resolve(await slack.listEmojis(link.slackToken));
      fetchedAt = now();
      failed.clear();
    } catch (err) {
      failed.set(id, { at: now(), needsSignIn: err instanceof SlackMissingScope });
    } finally {
      fetching.delete(id);
    }
  }

  async function load(link: Link) {
    const id = idOf(link);
    if (fetchedAt !== null && now() - fetchedAt < REFRESH_MS) return;
    if (now() - (failed.get(id)?.at ?? -Infinity) < RETRY_MS) return;
    if (!fetching.has(id)) fetching.set(id, refresh(link));
    await Promise.race([fetching.get(id), sleep(WAIT_MS, null, { ref: false })]);
  }

  const results = (link: Link, emojis: EmojiInfo[]): EmojiResults => ({
    emojis, complete: fetchedAt !== null, needsSignIn: fetchedAt === null && (failed.get(idOf(link))?.needsSignIn ?? false),
  });

  return {
    async search(link: Link, query: string) {
      await load(link);
      const found = query
        ? [...all.values()].map((emoji) => ({ emoji, score: rank(emoji.name, query) })).filter(({ score }) => score >= 0)
        : [];
      found.sort((a, b) => a.score - b.score || a.emoji.name.length - b.emoji.name.length || (a.emoji.name < b.emoji.name ? -1 : 1));
      return results(link, found.slice(0, MAX_FOUND).map(({ emoji }) => emoji));
    },
    async find(link: Link, names: string[]) {
      await load(link);
      return results(link, names.slice(0, MAX_NAMES).flatMap((name) => all.get(name) ?? []));
    },
    /** After they sign in again. */
    retry: (key: UserKey) => void failed.delete(idOf(key)),
  };
}
