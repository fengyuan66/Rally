// Reads OpenStreetMap `opening_hours` strings ("Mo-Fr 08:00-17:00; Sa 10:00-14:00")
// well enough to say whether a place is open at a given time. Only the common
// forms are understood. Anything else answers "don't know" (null), never a
// guess, so a place is only ever treated as closed when its hours say so.
// Holiday and date rules ("PH off", "Dec 25 off") are skipped: on those days
// the answer may be wrong, but only towards "open". DOCUMENTATION/places-data.md.

export type OpenState = "open" | "closed";

/** Minutes after midnight. `end` may pass 1,440 when a span runs past midnight. */
interface Span {
  start: number;
  end: number;
}

/** Monday first. An unset day is closed, as in OpenStreetMap. */
type Week = Span[][];

const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY = "(?:Mo|Tu|We|Th|Fr|Sa|Su)";
const DAY_SELECTOR = new RegExp(`^${DAY}(?:-${DAY})?(?:\\s*,\\s*${DAY}(?:-${DAY})?)*$`);
const TIME = /^([01]?\d|2[0-4]):([0-5]\d)$/;
// Rules for holidays, months, dates or weeks. Skipped, not refused.
const SKIPPED_RULE = /^(PH|SH|easter|week\b|\d{4}\b|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b)/i;

function minutes(text: string): number | null {
  const match = TIME.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1]) * 60 + Number(match[2]);
  return value <= 1440 ? value : null;
}

function days(selector: string): number[] | null {
  if (!DAY_SELECTOR.test(selector)) return null;
  const found = new Set<number>();
  for (const part of selector.split(",")) {
    const [from, to] = part.trim().split("-").map((day) => DAYS.indexOf(day));
    if (to === undefined) {
      found.add(from);
      continue;
    }
    // "Fr-Mo" wraps over the weekend.
    for (let day = from; ; day = (day + 1) % 7) {
      found.add(day);
      if (day === to) break;
    }
  }
  return [...found];
}

function spans(text: string): Span[] | null {
  const found: Span[] = [];
  for (const range of text.split(",")) {
    const [from, to, extra] = range.split("-");
    if (to === undefined || extra !== undefined) return null;
    const start = minutes(from);
    const end = minutes(to);
    if (start === null || end === null || start >= 1440) return null;
    found.push({ start, end: end <= start ? end + 1440 : end });
  }
  return found;
}

/** One rule: an optional day selector, then times or "off". */
function rule(text: string): { days: number[]; spans: Span[] } | null {
  const match = /^(.*?)\s*((?:\d{1,2}:\d{2}-\d{1,2}:\d{2}\s*,\s*)*\d{1,2}:\d{2}-\d{1,2}:\d{2}|off|closed)$/i.exec(text);
  if (!match) return null;
  const selected = match[1] ? days(match[1]) : [0, 1, 2, 3, 4, 5, 6];
  if (!selected) return null;
  const times = /^(off|closed)$/i.test(match[2]) ? [] : spans(match[2].replace(/\s+/g, ""));
  return times ? { days: selected, spans: times } : null;
}

/** The week the text describes, or null when it uses forms this file skips. */
export function parseOpeningHours(text: string): Week | null {
  const hours = text.trim();
  if (!hours || /["|]|unknown|\+|sunrise|sunset|dawn|dusk|\[/i.test(hours)) return null;
  if (hours === "24/7") return DAYS.map(() => [{ start: 0, end: 1440 }]);

  const week: Week = DAYS.map(() => []);
  let understood = 0;
  for (const statement of hours.split(";").map((part) => part.trim()).filter(Boolean)) {
    // "Mo, We 10:00-18:00, Th-Sa 10:00-20:00": a comma before a day starts an
    // extra rule that adds to this one, unless no time came before it.
    const pieces: string[] = [];
    for (const piece of statement.split(new RegExp(`\\s*,\\s*(?=${DAY}\\b)`))) {
      const last = pieces.length - 1;
      if (last >= 0 && !/\d|off|closed/i.test(pieces[last])) pieces[last] += `, ${piece}`;
      else pieces.push(piece);
    }
    if (SKIPPED_RULE.test(pieces[0])) continue;
    const rules = pieces.map(rule);
    if (rules.some((parsed) => parsed === null)) return null;
    // A later statement replaces earlier ones on the days it names.
    for (const day of new Set(rules.flatMap((parsed) => parsed!.days))) week[day] = [];
    for (const parsed of rules) for (const day of parsed!.days) week[day].push(...parsed!.spans);
    understood++;
  }
  return understood > 0 ? week : null;
}

/** Day (Monday = 0) and minutes after midnight, on the clock of a time zone. */
export function localTime(date: Date, timeZone: string): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(part("weekday"));
  return { day, minutes: Number(part("hour")) * 60 + Number(part("minute")) };
}

/** Open or closed at that moment, or null when the hours cannot say. */
export function openStateAt(hours: string | undefined, date: Date, timeZone: string): OpenState | null {
  if (!hours) return null;
  const week = parseOpeningHours(hours);
  if (!week) return null;
  let local: { day: number; minutes: number };
  try {
    local = localTime(date, timeZone);
  } catch {
    // A runtime without time-zone data: say nothing rather than guess.
    return null;
  }
  const { day, minutes: now } = local;
  if (day < 0) return null;
  const today = week[day].some((span) => span.start <= now && now < span.end);
  const lateLastNight = week[(day + 6) % 7].some((span) => span.start <= now + 1440 && now + 1440 < span.end);
  return today || lateLastNight ? "open" : "closed";
}

/**
 * True only when the hours say the place is closed now, or will be by the end
 * of the window. Unknown hours never count as closed.
 */
export function closedDuring(hours: string | undefined, from: Date, minutes: number, timeZone: string): boolean {
  return (
    openStateAt(hours, from, timeZone) === "closed" ||
    openStateAt(hours, new Date(from.getTime() + minutes * 60_000), timeZone) === "closed"
  );
}

/**
 * Writes seven days of open/close times in the same syntax, joining days that
 * match: "Mo-Th 11:00-23:00; Fr-Sa 11:00-01:00". A day without times is left
 * out, which reads as closed.
 */
export function formatWeek(week: ({ open: string; close: string } | null)[]): string | undefined {
  const text = week.map((times) => (times ? `${times.open}-${times.close}` : ""));
  const out: string[] = [];
  for (let day = 0; day < 7; ) {
    let last = day;
    while (last + 1 < 7 && text[last + 1] === text[day]) last++;
    if (text[day]) out.push(`${DAYS[day]}${last > day ? `-${DAYS[last]}` : ""} ${text[day]}`);
    day = last + 1;
  }
  return out.length > 0 ? out.join("; ") : undefined;
}
