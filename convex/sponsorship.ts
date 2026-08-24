import { action, query } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { requireUserId } from "./identity";
import { notionContentFields } from "./notions";
import {
  IS_STUB_SPONSORSHIP_PROVIDER,
  SPONSORSHIP_PRICE_CENTS,
  sponsorshipProvider,
} from "./sponsorshipProvider";

// The Business / Sponsored Notion path (plan.md 3.2). It sits next to the
// ID-check module for the same reason: the vendor lives behind
// convex/sponsorshipProvider.ts, and everything here only ever sees the
// decision, never a card number.
//
// Creating a business Notion is an action, not a mutation, because a real
// payment vendor is a network call. The stub resolves inline. The creator is
// read from ctx.auth (convex/identity.ts), never from an argument.

// What the create form needs to explain the sponsorship step: the price, and
// whether the charge is still faked.
export const pricing = query({
  args: {},
  returns: v.object({
    priceCents: v.number(),
    usingStubProvider: v.boolean(),
  }),
  handler: async () => ({
    priceCents: SPONSORSHIP_PRICE_CENTS,
    usingStubProvider: IS_STUB_SPONSORSHIP_PROVIDER,
  }),
});

export const createSponsored = action({
  args: { ...notionContentFields, businessName: v.string() },
  returns: v.id("notions"),
  handler: async (ctx, args): Promise<Id<"notions">> => {
    const userId = await requireUserId(ctx);

    // A Business Notion is a public listing, so it sits behind the same ID gate
    // as a public one. Check it before charging, so an unverified user is never
    // billed for a Notion the mutation will refuse. convex/notions.ts enforces
    // the same rule again, as defense in depth.
    const idStatus = await ctx.runQuery(api.idCheck.status, {});
    if (!idStatus?.idVerified) {
      throw new Error("Complete ID verification before sponsoring a business Notion");
    }

    const businessName = args.businessName.trim();
    if (businessName.length < 2) throw new Error("Enter the sponsoring business's name");

    const decision = await sponsorshipProvider.authorize({
      subjectKey: userId as string,
      businessName,
      amountCents: SPONSORSHIP_PRICE_CENTS,
      currency: "usd",
    });
    if (decision.outcome === "declined") {
      throw new Error(decision.reason);
    }

    // Strip `businessName`; it is not a notion content field. Everything else is
    // handed straight to the insert, with type/origin and the payment record
    // forced here so a client cannot forge them.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured off, deliberately dropped
    const { businessName: _name, ...content } = args;
    const notionId: Id<"notions"> = await ctx.runMutation(internal.notions.createInternal, {
      ...content,
      type: "business",
      origin: "user",
      createdBy: userId,
      sponsor: {
        businessName,
        provider: sponsorshipProvider.name,
        reference: decision.reference,
        amountCents: SPONSORSHIP_PRICE_CENTS,
      },
    });
    return notionId;
  },
});
