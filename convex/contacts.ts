import { mutation, query, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { publicProfile, requireUserId } from "./identity";

// Opt-in contact sharing after a Notion (plan.md section 3.6). The whole point
// of this module is privacy: the default is share-nothing, every exposure is an
// explicit per-member, per-field choice by the sharer, and a share is
// revocable. No query here ever returns a contact detail to someone it was not
// shared with — a caller reads a value only from a row whose `toUserId` is the
// caller. Like reviews.ts, the caller is never an argument; it comes from
// ctx.auth via requireUserId.

// The contact details Rally lets a user hand out. Deliberately small: an email,
// a phone number, and one free-form social handle (Instagram, Discord, …). The
// sharer types and confirms each value in the panel, so the app never forwards
// an auth email the user never agreed to expose.
const MAX_FIELD_LENGTH = 200;

// The shape stored on a share row and accepted from the client. Every field is
// optional so a share can carry any subset the sharer picked.
const contactFieldsValidator = v.object({
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  social: v.optional(v.string()),
});

type ContactFields = { email?: string; phone?: string; social?: string };

// Trim each field, cap its length, and drop the empties. Returns the cleaned
// object plus whether anything survived — an all-empty submission is treated as
// a revoke, never stored as a share of nothing.
function sanitizeFields(fields: ContactFields): { cleaned: ContactFields; hasAny: boolean } {
  const cleaned: ContactFields = {};
  for (const key of ["email", "phone", "social"] as const) {
    const raw = fields[key];
    if (raw === undefined) continue;
    const trimmed = raw.trim().slice(0, MAX_FIELD_LENGTH);
    if (trimmed) cleaned[key] = trimmed;
  }
  return { cleaned, hasAny: Object.keys(cleaned).length > 0 };
}

// Every rule that decides whether the caller may share in this Notion lives
// here, so the mutations and the query that drives the UI can never disagree.
// Deliberately does not reuse `requireMember`: that throws, and the panel needs
// to *render* the reason ("Contact sharing opens after the Notion closes")
// rather than crash.
type Eligibility =
  | { ok: true; notion: Doc<"notions">; members: Doc<"members">[] }
  | { ok: false; reason: string; notion: Doc<"notions"> | null; members: Doc<"members">[] };

async function checkSharer(
  ctx: QueryCtx,
  notionId: Id<"notions">,
  callerId: Id<"users">,
): Promise<Eligibility> {
  const notion = await ctx.db.get(notionId);
  if (!notion) return { ok: false, reason: "This Notion doesn't exist.", notion: null, members: [] };

  const members = await ctx.db
    .query("members")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();

  // plan.md section 3.6: the option to share contacts comes *after* a Notion.
  if (notion.state !== "closed") {
    return { ok: false, reason: "Contact sharing opens after the Notion closes.", notion, members };
  }
  // Only people who were actually in the group can share within it.
  if (!members.some((m) => m.userId === callerId)) {
    return { ok: false, reason: "Only members of this Notion can share contacts.", notion, members };
  }

  return { ok: true, notion, members };
}

/**
 * Share (or update) the contact fields the caller chose to expose to ONE other
 * member of ONE closed Notion.
 *
 * Rejects, server-side: a caller who isn't signed in, a Notion that is still
 * open, a sharer who wasn't a member, a recipient who wasn't a member, and
 * sharing with yourself. Re-submitting replaces the existing row, so the
 * (notion, from, to) triple stays unique — and re-sharing with fewer fields is
 * how a user narrows what they expose. Submitting no non-empty field at all is
 * treated as a revoke: the row is removed rather than stored empty.
 */
export const share = mutation({
  args: {
    notionId: v.id("notions"),
    toUserId: v.id("users"),
    fields: contactFieldsValidator,
  },
  handler: async (ctx, args) => {
    const fromUserId = await requireUserId(ctx);
    const eligibility = await checkSharer(ctx, args.notionId, fromUserId);
    if (!eligibility.ok) throw new Error(eligibility.reason);

    if (args.toUserId === fromUserId) {
      throw new Error("You can't share your contact with yourself.");
    }
    if (!eligibility.members.some((m) => m.userId === args.toUserId)) {
      throw new Error("That person wasn't in this Notion.");
    }

    const { cleaned, hasAny } = sanitizeFields(args.fields);

    const existing = await ctx.db
      .query("contactShares")
      .withIndex("by_notion_and_from_and_to", (q) =>
        q
          .eq("notionId", args.notionId)
          .eq("fromUserId", fromUserId)
          .eq("toUserId", args.toUserId),
      )
      .unique();

    // Nothing to share → make sure nothing is shared. This is the "turn it off"
    // path when the user clears every field.
    if (!hasAny) {
      if (existing) await ctx.db.delete(existing._id);
      return null;
    }

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { fields: cleaned, updatedAt: now });
      return existing._id;
    }

    return await ctx.db.insert("contactShares", {
      notionId: args.notionId,
      fromUserId,
      toUserId: args.toUserId,
      fields: cleaned,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/**
 * Revoke a share the caller made — turn sharing back off after the fact
 * (plan.md section 5's open question, answered: yes, sharing is revocable). Only
 * the sharer can revoke their own share, and only their own row is touched.
 */
export const revoke = mutation({
  args: { notionId: v.id("notions"), toUserId: v.id("users") },
  handler: async (ctx, { notionId, toUserId }) => {
    const fromUserId = await requireUserId(ctx);
    const existing = await ctx.db
      .query("contactShares")
      .withIndex("by_notion_and_from_and_to", (q) =>
        q.eq("notionId", notionId).eq("fromUserId", fromUserId).eq("toUserId", toUserId),
      )
      .unique();
    if (existing) await ctx.db.delete(existing._id);
    return null;
  },
});

/**
 * Drives the contact-sharing panel on a closed Notion. Returns the same
 * eligibility verdict the mutations enforce, the roster of fellow members with
 * what the caller has ALREADY chosen to share with each (the caller's own
 * outgoing rows, safe to return), and the contacts other members chose to share
 * WITH the caller.
 *
 * The privacy contract of this feature lives in the two reads below: `mine`
 * scans only rows the caller sent (`fromUserId` = caller), and `received` scans
 * only rows addressed to the caller (`toUserId` = caller). A contact value is
 * never returned to anyone but the recipient the sharer picked.
 */
export const forNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireUserId(ctx);
    const eligibility = await checkSharer(ctx, notionId, userId);

    if (!eligibility.ok) {
      return {
        canShare: false as const,
        reason: eligibility.reason,
        state: eligibility.notion?.state ?? null,
        members: [],
        received: [],
        sharedCount: 0,
      };
    }

    // The caller's own outgoing shares, keyed by recipient so the panel can
    // prefill and edit what they already chose.
    const mine = await ctx.db
      .query("contactShares")
      .withIndex("by_notion_and_from", (q) =>
        q.eq("notionId", notionId).eq("fromUserId", userId),
      )
      .collect();
    const byRecipient = new Map(mine.map((s) => [s.toUserId, s]));

    const members = await Promise.all(
      eligibility.members
        .filter((m) => m.userId !== userId)
        .map(async (m) => {
          const myShare = byRecipient.get(m.userId) ?? null;
          return {
            userId: m.userId,
            user: publicProfile(await ctx.db.get(m.userId)),
            // The caller's own chosen fields for this person, or null if none.
            sharedFields: myShare ? myShare.fields : null,
          };
        }),
    );

    // The contacts OTHER members chose to expose to the caller. This is the only
    // place contact values leave the sharer's control, and only ever toward the
    // one recipient they named.
    const received = await Promise.all(
      (
        await ctx.db
          .query("contactShares")
          .withIndex("by_notion_and_to", (q) =>
            q.eq("notionId", notionId).eq("toUserId", userId),
          )
          .collect()
      ).map(async (s) => ({
        fromUserId: s.fromUserId,
        user: publicProfile(await ctx.db.get(s.fromUserId)),
        fields: s.fields,
      })),
    );

    return {
      canShare: true as const,
      reason: null,
      state: eligibility.notion.state,
      members,
      received,
      sharedCount: mine.length,
    };
  },
});
