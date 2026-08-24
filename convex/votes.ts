import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireMember } from "./identity";

export const createVote = mutation({
  args: {
    notionId: v.id("notions"),
    question: v.string(),
    options: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const createdBy = await requireMember(ctx, args.notionId);
    const question = args.question.trim();
    const options = args.options.map((o) => o.trim()).filter((o) => o.length > 0);
    if (!question) throw new Error("Question is required");
    if (options.length < 2) throw new Error("At least 2 options are required");

    return await ctx.db.insert("votes", {
      notionId: args.notionId,
      question,
      options,
      createdBy,
      createdAt: Date.now(),
    });
  },
});

export const castBallot = mutation({
  args: {
    voteId: v.id("votes"),
    optionIndex: v.number(),
  },
  handler: async (ctx, { voteId, optionIndex }) => {
    const vote = await ctx.db.get(voteId);
    if (!vote) throw new Error("Vote not found");
    const userId = await requireMember(ctx, vote.notionId);
    if (optionIndex < 0 || optionIndex >= vote.options.length) {
      throw new Error("Invalid option");
    }

    const existing = await ctx.db
      .query("voteBallots")
      .withIndex("by_vote_and_user", (q) => q.eq("voteId", voteId).eq("userId", userId))
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, { optionIndex });
      return existing._id;
    }

    return await ctx.db.insert("voteBallots", { voteId, userId, optionIndex });
  },
});

// Sets or clears one option's geotag (CM4) — "a user who is not familiar
// with the locale" gets a place name and coordinates for the option they'd
// otherwise be voting on blind. `optionGeotags` is parallel to `options` by
// index; a shorter or missing array is padded with `undefined` entries so a
// vote created before this shipped can still gain a geotag.
export const setOptionGeotag = mutation({
  args: {
    notionId: v.id("notions"),
    voteId: v.id("votes"),
    optionIndex: v.number(),
    geotag: v.union(
      v.object({
        lat: v.number(),
        lng: v.number(),
        placeId: v.optional(v.id("places")),
        label: v.optional(v.string()),
      }),
      v.null(),
    ),
  },
  handler: async (ctx, { notionId, voteId, optionIndex, geotag }) => {
    await requireMember(ctx, notionId);
    const vote = await ctx.db.get(voteId);
    if (!vote || vote.notionId !== notionId) throw new Error("Vote not found");
    if (optionIndex < 0 || optionIndex >= vote.options.length) {
      throw new Error("Invalid option");
    }

    const geotags = [...(vote.optionGeotags ?? [])];
    while (geotags.length < vote.options.length) geotags.push(null);
    geotags[optionIndex] = geotag;
    await ctx.db.patch(voteId, { optionGeotags: geotags });
  },
});

export const listForNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    return await ctx.db
      .query("votes")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
  },
});

// `myOptionIndex` is the signed-in user's own ballot — previously any client
// could read anyone's by passing their id.
export const results = query({
  args: { voteId: v.id("votes") },
  handler: async (ctx, { voteId }) => {
    const vote = await ctx.db.get(voteId);
    if (!vote) return null;
    const userId = await requireMember(ctx, vote.notionId);

    const ballots = await ctx.db
      .query("voteBallots")
      .withIndex("by_vote", (q) => q.eq("voteId", voteId))
      .collect();

    const counts = vote.options.map(
      (_, i) => ballots.filter((b) => b.optionIndex === i).length,
    );

    const myBallot = ballots.find((b) => b.userId === userId);

    return {
      question: vote.question,
      options: vote.options,
      optionGeotags: vote.optionGeotags ?? [],
      counts,
      totalBallots: ballots.length,
      myOptionIndex: myBallot ? myBallot.optionIndex : null,
    };
  },
});
