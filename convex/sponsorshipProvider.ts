/**
 * ============================================================================
 * SPONSORSHIP / BILLING PROVIDER — STUB. REPLACE THIS FILE, NOTHING ELSE.
 * ============================================================================
 *
 * plan.md §3.2 states that a Business / Sponsored Notion is one "a business
 * sets up or pays for". Rally has no payment vendor yet, so this module fakes
 * the charge. It follows the same shape as convex/idCheckProvider.ts on
 * purpose: everything vendor-specific hides behind `SponsorshipProvider`, and
 * the rest of the app (convex/sponsorship.ts, convex/notions.ts, the UI) only
 * ever sees the decision and the opaque reference, never a card number.
 *
 * To go live with a real vendor (Stripe, Paddle, Lemon Squeezy, …):
 *
 *   1. Write a new object implementing `SponsorshipProvider`. Read its API key
 *      from `process.env` — `sponsorship.createSponsored` is a Convex *action*,
 *      so a real implementation may do network I/O.
 *   2. Point `sponsorshipProvider` at it. Do not change the interface.
 *   3. Most vendors take a real payment through a hosted checkout and confirm
 *      it by webhook, not inline. For that flow, return
 *      `{ outcome: "pending", reference }` from `authorize`, create the Notion
 *      in a held state, and flip it live from a `convex/http.ts` webhook route.
 *      This stub resolves inline, so the flow here is one step.
 *
 * NO REAL MONEY MOVES while this stub is in place. `amountCents` is recorded on
 * the Notion for display and accounting only.
 */

/** Rally's flat price to list one Business / Sponsored Notion, in cents. */
export const SPONSORSHIP_PRICE_CENTS = 4900;

export interface SponsorshipCharge {
  /** Opaque to the provider; useful as an idempotency key. */
  subjectKey: string;
  businessName: string;
  amountCents: number;
  currency: "usd";
}

export type SponsorshipDecision =
  | { outcome: "authorized"; reference: string }
  | { outcome: "declined"; reference: string; reason: string };

export interface SponsorshipProvider {
  /** Recorded on the Notion so a sponsorship can be traced to its vendor. */
  readonly name: string;
  authorize(charge: SponsorshipCharge): Promise<SponsorshipDecision>;
}

/**
 * The stand-in. It only checks that a business name and a positive amount are
 * present — it charges nothing, which is exactly why it must not ship to
 * production.
 *
 * Test hook: any business name starting with "DECLINE" is refused, so the
 * declined branch of the UI can be exercised without a vendor.
 */
export const stubSponsorshipProvider: SponsorshipProvider = {
  name: "stub",

  async authorize(charge) {
    const reference = `stub_${charge.subjectKey}_${Date.now().toString(36)}`;
    const businessName = charge.businessName.trim();

    if (businessName.toUpperCase().startsWith("DECLINE")) {
      return { outcome: "declined", reference, reason: "The card was declined." };
    }
    if (businessName.length < 2) {
      return { outcome: "declined", reference, reason: "A business name is required." };
    }
    if (!Number.isFinite(charge.amountCents) || charge.amountCents <= 0) {
      return { outcome: "declined", reference, reason: "The charge amount is not valid." };
    }

    return { outcome: "authorized", reference };
  },
};

/** The provider the app uses. Swap this line, and only this line, for a vendor. */
export const sponsorshipProvider: SponsorshipProvider = stubSponsorshipProvider;

/** True while Rally is still faking the charge with the stub above. */
export const IS_STUB_SPONSORSHIP_PROVIDER =
  sponsorshipProvider.name === stubSponsorshipProvider.name;
