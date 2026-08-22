/**
 * ============================================================================
 * DOCUMENT VERIFICATION PROVIDER — STUB. REPLACE THIS FILE, NOTHING ELSE.
 * ============================================================================
 *
 * plan.md §3.5 states, without a question mark, that a Public Notion is open
 * to a user only after an ID check. Rally has no document-verification vendor
 * yet, so this module fakes one.
 *
 * Everything vendor-specific lives behind `IdDocumentProvider` below. The rest
 * of the app (convex/idCheck.ts, convex/notions.ts, the UI) only ever sees the
 * decision, never the document. To go live with a real vendor (Persona,
 * Stripe Identity, Veriff, Onfido, …):
 *
 *   1. Write a new object implementing `IdDocumentProvider`. Read its API key
 *      from `process.env` — `idCheck.submit` is a Convex *action*, so a real
 *      implementation may do network I/O.
 *   2. Point `idDocumentProvider` at it. Do not change the interface.
 *   3. Most vendors decide asynchronously via a webhook rather than in the
 *      request. Return `{ outcome: "pending", reference }` from `review`, then
 *      add a `convex/http.ts` route that calls
 *      `internal.idCheck.recordDecision` when the webhook lands. That mutation
 *      already accepts a late decision; only the route has to be written.
 *
 * The raw document fields in `IdDocumentSubmission` are passed to the provider
 * and then dropped. They are never written to the database — see
 * `convex/idCheck.ts`, which persists only the decision and the provider's
 * opaque reference.
 */

export const ID_DOCUMENT_TYPES = ["passport", "drivers_license", "national_id"] as const;
export type IdDocumentType = (typeof ID_DOCUMENT_TYPES)[number];

export interface IdDocumentSubmission {
  /** Opaque to the provider; useful as an idempotency key. */
  subjectKey: string;
  documentType: IdDocumentType;
  documentNumber: string;
  fullName: string;
  /** "YYYY-MM-DD". */
  dateOfBirth: string;
}

export type IdDocumentDecision =
  | { outcome: "verified"; reference: string }
  | { outcome: "rejected"; reference: string; reason: string }
  /** The vendor will call back later; see the webhook note above. */
  | { outcome: "pending"; reference: string };

export interface IdDocumentProvider {
  /** Recorded on the user row so a decision can be traced to its vendor. */
  readonly name: string;
  review(submission: IdDocumentSubmission): Promise<IdDocumentDecision>;
}

/** Rally's minimum age for a Public Notion. */
export const MINIMUM_AGE_YEARS = 18;

function ageOn(dateOfBirth: string, now: Date): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!match) return null;
  const [, y, m, d] = match;
  const born = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (Number.isNaN(born.getTime())) return null;
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - born.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < born.getUTCDate())) age -= 1;
  return age;
}

/**
 * The stand-in. It checks shape and age only — it cannot tell a real document
 * from a typed-in string, which is exactly why it must not ship to production.
 *
 * Test hook: any document number starting with "REJECT" is refused, so the
 * rejected branch of the UI can be exercised without a vendor.
 */
export const stubIdDocumentProvider: IdDocumentProvider = {
  name: "stub",

  async review(submission) {
    const reference = `stub_${submission.subjectKey}_${Date.now().toString(36)}`;
    const documentNumber = submission.documentNumber.trim();

    if (documentNumber.toUpperCase().startsWith("REJECT")) {
      return { outcome: "rejected", reference, reason: "The provider could not read this document." };
    }
    if (documentNumber.length < 6) {
      return { outcome: "rejected", reference, reason: "That document number is too short to be genuine." };
    }
    if (submission.fullName.trim().length < 2) {
      return { outcome: "rejected", reference, reason: "The name on the document is missing." };
    }

    const age = ageOn(submission.dateOfBirth, new Date());
    if (age === null) {
      return { outcome: "rejected", reference, reason: "The date of birth could not be read." };
    }
    if (age < MINIMUM_AGE_YEARS) {
      return {
        outcome: "rejected",
        reference,
        reason: `Rally requires members of Public Notions to be ${MINIMUM_AGE_YEARS} or older.`,
      };
    }

    return { outcome: "verified", reference };
  },
};

/** The provider the app uses. Swap this line, and only this line, for a vendor. */
export const idDocumentProvider: IdDocumentProvider = stubIdDocumentProvider;

/** True while Rally is still checking documents with the stub above. */
export const IS_STUB_PROVIDER = idDocumentProvider.name === stubIdDocumentProvider.name;
