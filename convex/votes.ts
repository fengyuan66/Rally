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
      counts,
      totalBallots: ballots.length,
      myOptionIndex: myBallot ? myBallot.optionIndex : null,
    };
  },
});
