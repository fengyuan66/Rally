// Age rules, shared by the profile form and convex/access.ts so the two can
// never disagree. A birth date is a plain "YYYY-MM-DD" string.

export const ADULT_AGE = 18;

/** A real calendar date, not in the future and not absurdly long ago. */
export function isValidBirthDate(birthDate: string, now = Date.now()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return false;
  const parsed = new Date(`${birthDate}T00:00:00Z`);
  // Rejects dates that roll over, such as 2010-02-31.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthDate) return false;
  return birthDate >= "1900-01-01" && parsed.getTime() <= now;
}

/** No birth date, or an unreadable one, counts as under 18. */
export function isUnder18(birthDate: string | undefined | null, now = Date.now()): boolean {
  if (!birthDate || !isValidBirthDate(birthDate, now)) return true;
  // Wait until the birthday has arrived everywhere on Earth (UTC-12), so nobody
  // counts as an adult a few hours early.
  const today = new Date(now - 12 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [year, monthAndDay] = [Number(birthDate.slice(0, 4)), birthDate.slice(4)];
  return `${year + ADULT_AGE}${monthAndDay}` > today;
}
