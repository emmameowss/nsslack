import type { NewSession, PlaySession, Presence, SessionPatch } from './types.js';

/** A break this short doesn't end a session. */
export const BREAK_MS = 3 * 60_000;
/** The longest we can lose track and still assume they kept playing. */
export const OUTAGE_MS = 30 * 60_000;

/** Nintendo's times can be wrong, so only trust one between two checks. */
const within = (after: number, until: number, ...times: (number | undefined)[]) =>
  times.find((time) => time !== undefined && time > after && time <= until);

function planStart(latest: PlaySession | null, presence: Presence, at: number, previousAt: number | null): NewSession | undefined {
  if (!presence.playing) return undefined;
  const known = Math.max(previousAt ?? 0, latest?.lastSeenAt ?? 0);
  const resumed = latest !== null && latest.final && at - (latest.endedAt ?? 0) <= BREAK_MS;
  const approximate = at - known > BREAK_MS || resumed;
  const startedAt = (approximate ? undefined : within(known, at, presence.changedAt)) ?? at;
  return { gameId: presence.gameId, startedAt, lastSeenAt: at, approximate };
}

/** What a check changes. `latest` is their newest session, `previousAt` their last recorded check. */
export function planSession(latest: PlaySession | null, presence: Presence, checkedAt: number, previousAt: number | null):
  { update?: SessionPatch; start?: NewSession } {
  // The clock can go back.
  const at = Math.max(checkedAt, latest?.lastSeenAt ?? 0);
  const start = planStart(latest, presence, at, previousAt);
  const starting = start && { start };
  if (!latest) return { ...starting };

  const { lastSeenAt, endedAt } = latest;
  const same = presence.playing && presence.gameId === latest.gameId;
  if (endedAt !== null) {
    return same && !latest.final && at - endedAt <= BREAK_MS ? { update: { lastSeenAt: at, endedAt: null } } : { ...starting };
  }
  const lost = at - lastSeenAt > BREAK_MS;
  if (same && at - lastSeenAt <= OUTAGE_MS) return { update: { lastSeenAt: at, ...(lost && { approximate: true }) } };
  if (lost) return { update: { endedAt: lastSeenAt, approximate: true }, ...starting };
  const stoppedAt = within(lastSeenAt, at, presence.playing ? undefined : presence.loggedOutAt, presence.changedAt);
  return { update: { endedAt: stoppedAt ?? lastSeenAt }, ...starting };
}
