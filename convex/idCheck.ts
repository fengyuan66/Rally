import { action, internalMutation, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import {
  ID_DOCUMENT_TYPES,
  IS_STUB_PROVIDER,
  MINIMUM_AGE_YEARS,
  idDocumentProvider,
  type IdDocumentType,
} from "./idCheckProvider";

// The ID check from plan.md 3.5 / M3. The vendor lives behind
// convex/idCheckProvider.ts; this module owns the state on the `users` row and
// is the only thing the rest of the app talks to.
//
// IDENTITY SEAM: every function here still takes `userId` as an argument,
// matching the rest of the codebase's pre-auth convention (lib/devUser.ts).
// That means a caller can name any user, so this is NOT yet a real trust
// boundary. When Convex Auth lands, drop the `userId` arg and read
// `await getAuthUserId(ctx)` instead -- here and in convex/notions.ts, which
// carries the same note. The gate logic itself does not change.

const documentTypeValidator = v.union(
  v.literal("passport"),
  v.literal("drivers_license"),
  v.literal("national_id"),
);

const idCheckStatusValidator = v.object({
  status: v.union(
    v.literal("unstarted"),
    v.literal("pending"),
    v.literal("verified"),
    v.literal("rejected"),
  ),
  idVerified: v.boolean(),
  documentType: v.optional(documentTypeValidator),
  submittedAt: v.optional(v.number()),
  decidedAt: v.optional(v.number()),
  rejectionReason: v.optional(v.string()),
  /** True while the stub provider is in place -- the UI says so out loud. */
  usingStubProvider: v.boolean(),
  minimumAgeYears: v.number(),
  documentTypes: v.array(v.string()),
});

// What the UI needs to explain why the Public option is locked, and what to do
// about it.
export const status = query({
  args: { userId: v.id("users") },
  returns: v.union(v.null(), idCheckStatusValidator),
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    if (!user) return null;
    const check = user.idCheck;
    return {
      status: check?.status ?? ("unstarted" as const),
      idVerified: user.idVerified,
      documentType: check?.documentType,
      submittedAt: check?.submittedAt,
      decidedAt: check?.decidedAt,
      rejectionReason: check?.rejectionReason,
      usingStubProvider: IS_STUB_PROVIDER,
      minimumAgeYears: MINIMUM_AGE_YEARS,
      documentTypes: [...ID_DOCUMENT_TYPES],
    };
  },
});

// Writes the provider's decision to the user row. Internal on purpose: only
// the action below and (once a real vendor is wired) the webhook in
// convex/http.ts may move a user to "verified". A client mutation that could
// set `idVerified` would defeat the whole gate.
export const recordDecision = internalMutation({
  args: {
    userId: v.id("users"),
    provider: v.string(),
    reference: v.string(),
    documentType: documentTypeValidator,
    outcome: v.union(v.literal("pending"), v.literal("verified"), v.literal("rejected")),
    reason: v.optional(v.string()),
    submittedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) throw new Error("Unknown user");

    await ctx.db.patch(args.userId, {
      idVerified: args.outcome === "verified",
      idCheck: {
        status: args.outcome,
        provider: args.provider,
        reference: args.reference,
        documentType: args.documentType,
        submittedAt: args.submittedAt,
        decidedAt: args.outcome === "pending" ? undefined : Date.now(),
        rejectionReason: args.outcome === "rejected" ? args.reason : undefined,
      },
    });
    return null;
  },
});

// The user-facing entry point. An action rather than a mutation because a real
// provider is a network call; the stub just resolves immediately.
//
// The document fields below are handed to the provider and then dropped. They
// are deliberately not stored: the decision and the provider's reference are
// all Rally needs to keep.
export const submit = action({
  args: {
    userId: v.id("users"),
    documentType: documentTypeValidator,
    documentNumber: v.string(),
    fullName: v.string(),
    dateOfBirth: v.string(),
  },
  returns: v.object({
    outcome: v.union(v.literal("pending"), v.literal("verified"), v.literal("rejected")),
    reason: v.optional(v.string()),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ outcome: "pending" | "verified" | "rejected"; reason?: string }> => {
    const submittedAt = Date.now();
    const decision = await idDocumentProvider.review({
      subjectKey: args.userId as string,
      documentType: args.documentType as IdDocumentType,
      documentNumber: args.documentNumber,
      fullName: args.fullName,
      dateOfBirth: args.dateOfBirth,
    });

    await ctx.runMutation(internal.idCheck.recordDecision, {
      userId: args.userId as Id<"users">,
      provider: idDocumentProvider.name,
      reference: decision.reference,
      documentType: args.documentType,
      outcome: decision.outcome,
      reason: decision.outcome === "rejected" ? decision.reason : undefined,
      submittedAt,
    });

    return {
      outcome: decision.outcome,
      reason: decision.outcome === "rejected" ? decision.reason : undefined,
    };
  },
});
