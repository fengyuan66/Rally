// Shared rules for the RALLY flow's lobby: the member cap, the shareable
// invite link, and the name-and-password join from plan.md section 3.3.
// Client and server both import this so the form and the mutation can never
// disagree about what a legal cap or password is.

/** A Notion always has its owner, so a cap below 2 would be a room of one. */
export const MEMBER_CAP_MIN = 2;
export const MEMBER_CAP_MAX = 100;
export const DEFAULT_MEMBER_CAP = 8;

export const MIN_JOIN_PASSWORD_LENGTH = 4;
export const MAX_JOIN_PASSWORD_LENGTH = 72;

/** The owner's "house rules" note (plan.md 3.3). A line or two, not an essay. */
export const HOUSE_RULES_MAX_LENGTH = 500;

/** Fewest people a plan can be told to need. Its owner is one of them. */
export const MIN_YESES_MIN = 2;

/** Trip stops a Notion can be made with. */
export const MAX_DRAFT_STOPS = 40;

/** The name of a meeting place its maker has not picked yet. Its position is only their area. */
export const PLACE_TO_BE_DECIDED = "Around here, exact spot to be decided";

/** Long enough that guessing a link is hopeless, short enough to read aloud. */
export const INVITE_CODE_LENGTH = 12;

export function clampMemberCap(cap: number): number {
  return Math.min(MEMBER_CAP_MAX, Math.max(MEMBER_CAP_MIN, Math.round(cap)));
}

/**
 * The lookup key for the name-and-password join. A user types the Notion's
 * name the way they heard it, so the key ignores case, punctuation, and
 * spacing — "Midnight Dumpling Run!" and "midnight  dumpling run" match.
 */
export function normalizeJoinName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function isValidJoinPassword(password: string): boolean {
  return (
    password.length >= MIN_JOIN_PASSWORD_LENGTH &&
    password.length <= MAX_JOIN_PASSWORD_LENGTH
  );
}

export function isValidHouseRules(text: string): boolean {
  return text.length <= HOUSE_RULES_MAX_LENGTH;
}

/** The link the owner shares. Absolute, because it leaves the app. */
export function inviteUrl(origin: string, code: string): string {
  return `${origin.replace(/\/$/, "")}/join/${code}`;
}

/**
 * "Leave in" is what the map card shows, and the RALLY form collects a real
 * start time instead. Derive one from the other so a hand-made Notion reads
 * the same as an AI-made one.
 */
export function leaveInMinutesFor(startsAt: number, walkMinutes: number, now = Date.now()): number {
  const untilStart = Math.round((startsAt - now) / 60_000);
  return Math.max(0, untilStart - walkMinutes);
}

/** Further ahead than this, the start says more than a count of minutes. */
const COUNT_DOWN_MINUTES = 180;

/** When to set off, for the map card and the room. Null once the plan is over. */
export function leaveText(
  notion: { state: string; startsAt?: number; leaveInMinutes: number; walkMinutes: number },
  now = Date.now(),
): string | null {
  if (notion.state === "closed") return null;
  if (notion.startsAt === undefined) {
    return notion.leaveInMinutes > 0 ? `leave in ${notion.leaveInMinutes} min` : "no time set yet";
  }
  if (notion.startsAt <= now) return "already started";
  const minutes = leaveInMinutesFor(notion.startsAt, notion.walkMinutes, now);
  if (minutes <= COUNT_DOWN_MINUTES) return minutes === 0 ? "leave now" : `leave in ${minutes} min`;
  const start = new Date(notion.startsAt).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `starts ${start}`;
}
