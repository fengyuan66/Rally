import { mutation, query, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";

const MAX_COMMENT_LENGTH = 500;
// How many recent reviews the profile standing carries back with it.
const RECENT_LIMIT = 5;

// Every rule that decides whether a review may be written lives here, so the
// mutation and the query that drives the UI can never disagree. The client is
// told *why* it can't review (for a helpful message), but it is never the
// thing that decides.
type Eligibility =
  | { ok: true; notion: Doc<"notions">; members: Doc<"members">[] }
  | { ok: false; reason: string; notion: Doc<"notions"> | null; members: Doc<"members">[] };

async function checkReviewer(
  ctx: QueryCtx,
  notionId: Id<"notions">,
  reviewerId: Id<"users">,
): Promise<Eligibility> {
  const notion = await ctx.db.get(notionId);
  if (!notion) return { ok: false, reason: "This Notion doesn't exist.", notion: null, members: [] };

  const members = await ctx.db
    .query("members")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();

  // plan.md section 3.5: a review is for accountability *after* the activity.
  if (notion.state !== "closed") {
    return { ok: false, reason: "Reviews open after the Notion closes.", notion, members };
  }
  // Only people who were actually in the group may review it.
  if (!members.some((m) => m.userId === reviewerId)) {
    return { ok: false, reason: "Only members of this Notion can review it.", notion, members };
  }

  return { ok: true, notion, members };
}

/**
 * Writes (or edits) one member's review of one other member of one Notion.
 *
 * Rejects, server-side: a Notion that is still open, a reviewer who was not a
 * member, a subject who was not a member, a self-review, and a rating outside
 * 1-5. Re-submitting patches the existing row, so the
 * (notion, reviewer, subject) triple stays unique.
 */
export const submit = mutation({
  args: {
    notionId: v.id("notions"),
    reviewerId: v.id("users"),
    subjectId: v.id("users"),
    rating: v.number(),
    comment: v.string(),
    showedUp: v.boolean(),
  },
  handler: async (ctx, args) => {
    const eligibility = await checkReviewer(ctx, args.notionId, args.reviewerId);
    if (!eligibility.ok) throw new Error(eligibility.reason);

    if (args.subjectId === args.reviewerId) {
      throw new Error("You can't review yourself.");
    }
    if (!eligibility.members.some((m) => m.userId === args.subjectId)) {
      throw new Error("That person wasn't in this Notion.");
    }
    if (!Number.isInteger(args.rating) || args.rating < 1 || args.rating > 5) {
      throw new Error("Rating must be a whole number from 1 to 5.");
    }

    const comment = args.comment.trim().slice(0, MAX_COMMENT_LENGTH);
    const now = Date.now();

    const existing = await ctx.db
      .query("reviews")
      .withIndex("by_notion_and_reviewer_and_subject", (q) =>
        q
          .eq("notionId", args.notionId)
          .eq("reviewerId", args.reviewerId)
          .eq("subjectId", args.subjectId),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        rating: args.rating,
        comment,
        showedUp: args.showedUp,
        updatedAt: now,
      });
      return existing._id;
    }

    return await ctx.db.insert("reviews", {
      notionId: args.notionId,
      reviewerId: args.reviewerId,
      subjectId: args.subjectId,
      rating: args.rating,
      comment,
      showedUp: args.showedUp,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/** Withdraw a review you wrote. Only the author can remove it. */
export const withdraw = mutation({
  args: { reviewId: v.id("reviews"), reviewerId: v.id("users") },
  handler: async (ctx, { reviewId, reviewerId }) => {
    const review = await ctx.db.get(reviewId);
    if (!review) return;
    if (review.reviewerId !== reviewerId) {
      throw new Error("You can only withdraw your own review.");
    }
    await ctx.db.delete(reviewId);
  },
});

/**
 * Drives the review panel in the closed-room state. Returns the same
 * eligibility verdict the mutation enforces, the roster of people this user
 * may review (with the review they already left, if any), and the reviews
 * this user received in this Notion.
 *
 * A user sees their own drafts and their own received reviews — never one
 * member's review of another member.
 */
export const forNotion = query({
  args: { notionId: v.id("notions"), userId: v.id("users") },
  handler: async (ctx, { notionId, userId }) => {
    const eligibility = await checkReviewer(ctx, notionId, userId);

    const mine = eligibility.ok
      ? await ctx.db
          .query("reviews")
          .withIndex("by_notion_and_reviewer", (q) =>
            q.eq("notionId", notionId).eq("reviewerId", userId),
          )
          .collect()
      : [];
    const bySubject = new Map(mine.map((r) => [r.subjectId, r]));

    const subjects = eligibility.ok
      ? await Promise.all(
          eligibility.members
            .filter((m) => m.userId !== userId)
            .map(async (m) => ({
              userId: m.userId,
              user: await ctx.db.get(m.userId),
              myReview: bySubject.get(m.userId) ?? null,
            })),
        )
      : [];

    // Received reviews are shown to the subject without the reviewer's
    // identity, so honest feedback doesn't cost anyone the group chat.
    const received = eligibility.ok
      ? (
          await ctx.db
            .query("reviews")
            .withIndex("by_notion", (q) => q.eq("notionId", notionId))
            .collect()
        )
          .filter((r) => r.subjectId === userId)
          .map((r) => ({
            _id: r._id,
            rating: r.rating,
            comment: r.comment,
            showedUp: r.showedUp,
          }))
      : [];

    return {
      canReview: eligibility.ok,
      reason: eligibility.ok ? null : eligibility.reason,
      state: eligibility.notion?.state ?? null,
      subjects,
      received,
      submittedCount: mine.length,
    };
  },
});

/**
 * A user's aggregate standing across every Notion they took part in — the
 * number the about-me profile shows. Individual comments come back only for
 * the user reading their own profile.
 */
export const standing = query({
  args: { userId: v.id("users"), viewerId: v.optional(v.id("users")) },
  handler: async (ctx, { userId, viewerId }) => {
    const reviews = await ctx.db
      .query("reviews")
      .withIndex("by_subject", (q) => q.eq("subjectId", userId))
      .collect();

    if (reviews.length === 0) {
      return {
        count: 0,
        averageRating: null,
        showUpRate: null,
        distribution: [0, 0, 0, 0, 0],
        recent: [],
      };
    }

    const total = reviews.reduce((sum, r) => sum + r.rating, 0);
    const showedUp = reviews.filter((r) => r.showedUp).length;
    const distribution = [1, 2, 3, 4, 5].map(
      (star) => reviews.filter((r) => r.rating === star).length,
    );

    const recent =
      viewerId === userId
        ? await Promise.all(
            [...reviews]
              .sort((a, b) => b.createdAt - a.createdAt)
              .slice(0, RECENT_LIMIT)
              .map(async (r) => {
                const notion = await ctx.db.get(r.notionId);
                return {
                  _id: r._id,
                  rating: r.rating,
                  comment: r.comment,
                  showedUp: r.showedUp,
                  createdAt: r.createdAt,
                  notionTitle: notion?.title ?? "a Notion",
                };
              }),
          )
        : [];

    return {
      count: reviews.length,
      averageRating: total / reviews.length,
      showUpRate: showedUp / reviews.length,
      distribution,
      recent,
    };
  },
});
