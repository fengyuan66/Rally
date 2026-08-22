import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

export const createVote = mutation({
  args: {
    notionId: v.id("notions"),
    createdBy: v.id("users"),
    question: v.string(),
    options: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const question = args.question.trim();
    const options = args.options.map((o) => o.trim()).filter((o) => o.length > 0);
    if (!question) throw new Error("Question is required");
    if (options.length < 2) throw new Error("At least 2 options are required");

    return await ctx.db.insert("votes", {
      notionId: args.notionId,
      question,
      options,
      createdBy: args.createdBy,
      createdAt: Date.now(),
    });
  },
});

export const castBallot = mutation({
  args: {
    voteId: v.id("votes"),
    userId: v.id("users"),
    optionIndex: v.number(),
  },
  handler: async (ctx, { voteId, userId, optionIndex }) => {
    const vote = await ctx.db.get(voteId);
    if (!vote) throw new Error("Vote not found");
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

export const listForNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    return await ctx.db
      .query("votes")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
  },
});

export const results = query({
  args: { voteId: v.id("votes"), userId: v.optional(v.id("users")) },
  handler: async (ctx, { voteId, userId }) => {
    const vote = await ctx.db.get(voteId);
    if (!vote) return null;

    const ballots = await ctx.db
      .query("voteBallots")
      .withIndex("by_vote", (q) => q.eq("voteId", voteId))
      .collect();

    const counts = vote.options.map(
      (_, i) => ballots.filter((b) => b.optionIndex === i).length,
    );

    const myBallot = userId ? ballots.find((b) => b.userId === userId) : undefined;

    return {
      question: vote.question,
      options: vote.options,
      counts,
      totalBallots: ballots.length,
      myOptionIndex: myBallot ? myBallot.optionIndex : null,
    };
  },
});
