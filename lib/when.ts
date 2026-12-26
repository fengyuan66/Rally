// When a raised hand is for, and when it comes down by itself. The server works
// it out (convex/statuses.ts) on the person's own clock; the Lobby shows it.

export type When = "now" | "tonight" | "weekend";

export const WHENS: { id: When; emoji: string; label: string; until: string }[] = [
  { id: "now", emoji: "⚡", label: "Now", until: "for the next 2 hours" },
  { id: "tonight", emoji: "🌙", label: "Tonight", until: "until 4 in the morning" },
  { id: "weekend", emoji: "🌤️", label: "This weekend", until: "until Sunday ends" },
];

export function whenById(id: string | null | undefined) {
  return WHENS.find((when) => when.id === id);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW_LASTS_MS = 2 * HOUR;
/** A night out ends at four in the morning, not at midnight. */
const NIGHT_ENDS_HOUR = 4;
/** Raising a hand for a time that is nearly over means the next one. */
const SHORTEST_MS = HOUR;

export type LocalDate = { year: number; month: number; day: number; hour: number; minute: number };

export function localDate(at: number, timeZone: string): LocalDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(at);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

const asUtc = (d: LocalDate) => Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute);

/** The moment a clock in that time zone shows this date and hour. */
export function momentOf(date: LocalDate, timeZone: string): number {
  const wanted = asUtc(date);
  let at = wanted;
  // Twice, because the first guess can land on the other side of a clock change.
  for (let i = 0; i < 2; i++) at += wanted - asUtc(localDate(at, timeZone));
  return at;
}

export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** When a hand raised at `now` comes down, on the clock of the person raising it. */
export function handExpiresAt(when: When, timeZone: string, now: number): number {
  if (when === "now") return now + NOW_LASTS_MS;

  const today = localDate(now, timeZone);
  const inDays = (days: number, hour: number) =>
    momentOf({ ...today, day: today.day + days, hour, minute: 0 }, timeZone);

  if (when === "tonight") {
    const morning = inDays(0, NIGHT_ENDS_HOUR);
    return morning - now >= SHORTEST_MS ? morning : inDays(1, NIGHT_ENDS_HOUR);
  }

  // The midnight between Sunday and Monday. Sunday is 0.
  const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
  const untilMonday = weekday === 0 ? 1 : 8 - weekday;
  const monday = inDays(untilMonday, 0);
  return monday - now >= SHORTEST_MS ? monday : inDays(untilMonday + 7, 0);
}

/** Nobody should have to answer an invite while they are asleep. */
const NIGHT_FROM_HOUR = 22;
const MORNING_HOUR = 10;
const EVENING_HOUR = 21;
/** What is left between answering and the start, so that people can still get ready. */
const NOTICE_MS = 2 * HOUR;
const MIN_TO_ANSWER_MS = HOUR;

/**
 * When a robot's invite has to be answered: after half of the time left, but never
 * more than half a day or in the last ten minutes. If that is at night there, it is
 * ten the next morning instead, or nine the evening before when the plan is too early
 * for that. A plan made at night for that same night leaves no better time.
 */
export function answerTime(startsAt: number, now: number, timeZone: string): number {
  const half = Math.min(startsAt - 10 * MINUTE, now + Math.min(12 * HOUR, (startsAt - now) / 2));
  const local = localDate(half, timeZone);
  if (local.hour >= MORNING_HOUR && local.hour < NIGHT_FROM_HOUR) return half;

  const inDays = (days: number, hour: number) =>
    momentOf({ ...local, day: local.day + days, hour, minute: 0 }, timeZone);
  const isBeforeMidnight = local.hour >= NIGHT_FROM_HOUR;
  const morning = inDays(isBeforeMidnight ? 1 : 0, MORNING_HOUR);
  if (morning <= startsAt - NOTICE_MS) return morning;
  const evening = inDays(isBeforeMidnight ? 0 : -1, EVENING_HOUR);
  return evening >= now + MIN_TO_ANSWER_MS ? evening : half;
}
