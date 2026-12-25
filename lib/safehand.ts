// Safehand's words and limits, shared by the server and the screens so that what
// someone is shown beforehand is what their contact really gets.

export type SafehandLevel = "alert" | "distress";

/** How long someone has to answer "Are you okay?" before their contact is told. */
export const ASK_MS = 5 * 60 * 1000;
export const MIN_TIMER_MS = 60 * 1000;
export const MAX_TIMER_MS = 14 * 24 * 60 * 60 * 1000;
export const MESSAGE_MAX_LENGTH = 1000;

/** Area sizes on offer, in meters. */
export const AREA_RADII = [200, 500, 1000, 2000, 5000];

/** The contact's notice in Rally. */
export function setOffText(level: SafehandLevel, name: string): string {
  return level === "distress"
    ? `${name} may need help. Their safehand went off and they didn’t answer “Are you okay?”.`
    : `Please check on ${name}. Their safehand went off and they didn’t answer “Are you okay?”.`;
}

/** The contact's lock screen. Anyone may read it, so only a distress names someone. */
export function setOffLockScreen(level: SafehandLevel, name: string): string {
  return level === "distress"
    ? `${name} may need help. Open Rally now.`
    : "A friend’s safehand went off. Open Rally to check on them.";
}

/** What the contact is told to do. */
export function whatToDo(level: SafehandLevel, name: string): string[] {
  if (level === "alert") {
    return [
      `Call or message ${name} and ask if they’re okay.`,
      "If you can’t reach them, look at what they sent below and try people who may be with them.",
      "If anything makes you think they’re in danger, call your local emergency number.",
    ];
  }
  return [
    `Call ${name} now. If they don’t pick up, message them and try people who may be with them.`,
    "Call your local emergency number right away if you can’t reach them quickly, if their message below says to, or if anything makes you think they’re hurt, lost or in danger. In Canada and the US it’s 911.",
    "You don’t have to wait 24 hours to report someone missing. Tell them where the person was going, their last known location, and when you last heard from them.",
  ];
}

export const NOT_AN_EMERGENCY_SERVICE =
  "Rally has not called emergency services, and it never does. If someone needs to call, it has to be you.";
