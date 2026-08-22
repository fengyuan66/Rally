// Shared copy and labels for the ID check (plan.md 3.5). Lives in lib/ rather
// than convex/ so the gate's message is identical on both sides: the server
// throws it from convex/notions.ts, the creation UI shows it before the user
// can even try. Mirrors the pattern in lib/places.ts.

export const PUBLIC_NOTION_REQUIRES_ID_CHECK =
  "Public Notions are open to anyone nearby, so Rally only lets ID-checked members create them. Finish the ID check in your profile to unlock this.";

export type IdCheckStatus = "unstarted" | "pending" | "verified" | "rejected";

export const ID_DOCUMENT_LABELS: Record<string, string> = {
  passport: "Passport",
  drivers_license: "Driver's licence",
  national_id: "National ID card",
};

/** One line explaining why the Public option is locked, given a check state. */
export function publicNotionLockReason(status: IdCheckStatus): string | null {
  switch (status) {
    case "verified":
      return null;
    case "pending":
      return "Your ID check is still with the provider. Public Notions unlock as soon as it clears.";
    case "rejected":
      return "Your last ID check was refused. Try again with a different document to unlock Public Notions.";
    case "unstarted":
      return PUBLIC_NOTION_REQUIRES_ID_CHECK;
  }
}
