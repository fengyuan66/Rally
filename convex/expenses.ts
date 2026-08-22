import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

export const listForNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const expenses = await ctx.db
      .query("expenses")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return await Promise.all(
      expenses.map(async (e) => ({ ...e, payer: await ctx.db.get(e.paidBy) })),
    );
  },
});

export const addExpense = mutation({
  args: {
    notionId: v.id("notions"),
    paidBy: v.id("users"),
    description: v.string(),
    amountCents: v.number(),
  },
  handler: async (ctx, args) => {
    const description = args.description.trim();
    if (!description) throw new Error("Description is required");
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new Error("Amount must be a positive integer number of cents");
    }
    return await ctx.db.insert("expenses", {
      notionId: args.notionId,
      paidBy: args.paidBy,
      description,
      amountCents: args.amountCents,
      createdAt: Date.now(),
    });
  },
});
