// Slot math shared by the Convex availability functions and the grid UI.
// A poll is a rectangle: `dates` are the columns, and each column is sliced
// into `slotCount` rows of `slotMinutes` starting at `startMinute` (minutes
// from local midnight). A cell is addressed by (date, slotIndex).

export const MAX_POLL_DATES = 31;
export const SLOT_MINUTE_CHOICES = [15, 30, 60] as const;
export const MAX_SLOTS_PER_DAY = 96;

export interface PollWindow {
  dates: string[];
  startMinute: number;
  endMinute: number;
  slotMinutes: number;
}

export function slotCountFor(window: PollWindow): number {
  return Math.max(0, Math.round((window.endMinute - window.startMinute) / window.slotMinutes));
}

/** Minutes-from-midnight of a slot's start. */
export function slotStartMinute(window: PollWindow, slotIndex: number): number {
  return window.startMinute + slotIndex * window.slotMinutes;
}

export function formatMinute(minute: number): string {
  const total = ((minute % 1440) + 1440) % 1440;
  const h24 = Math.floor(total / 60);
  const m = total % 60;
  const suffix = h24 < 12 ? "am" : "pm";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

export function formatSlotRange(window: PollWindow, slotIndex: number): string {
  const start = slotStartMinute(window, slotIndex);
  return `${formatMinute(start)}–${formatMinute(start + window.slotMinutes)}`;
}

/** "2026-08-22" -> a Date at local midnight (avoids the UTC parse of `new Date(str)`). */
export function parseDateKey(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Local wall-clock epoch ms for a cell — what `scheduleSlots.startTime` wants. */
export function cellToEpochMs(window: PollWindow, date: string, slotIndex: number): number {
  const base = parseDateKey(date);
  base.setMinutes(base.getMinutes() + slotStartMinute(window, slotIndex));
  return base.getTime();
}

export function isValidDateKey(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  return toDateKey(parseDateKey(date)) === date;
}

export function formatDateKey(date: string, opts: Intl.DateTimeFormatOptions = {}): string {
  return parseDateKey(date).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...opts,
  });
}

/** The next `count` days starting today, as date keys — the default poll range. */
export function upcomingDateKeys(count: number, from: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    out.push(toDateKey(d));
  }
  return out;
}

/**
 * Collapse consecutive available slot indexes into human ranges, e.g.
 * `[2,3,4,9]` -> "10am–11:30am, 1pm–1:30pm".
 */
export function describeSlots(window: PollWindow, slots: number[]): string {
  if (slots.length === 0) return "nothing yet";
  const sorted = [...slots].sort((a, b) => a - b);
  const runs: Array<[number, number]> = [];
  let runStart = sorted[0];
  let prev = sorted[0];
  for (const s of sorted.slice(1)) {
    if (s === prev + 1) {
      prev = s;
      continue;
    }
    runs.push([runStart, prev]);
    runStart = s;
    prev = s;
  }
  runs.push([runStart, prev]);
  return runs
    .map(
      ([a, b]) =>
        `${formatMinute(slotStartMinute(window, a))}–${formatMinute(
          slotStartMinute(window, b) + window.slotMinutes,
        )}`,
    )
    .join(", ");
}
