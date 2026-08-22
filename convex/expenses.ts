import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { publicProfile, requireMember } from "./identity";

export const listForNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const expenses = await ctx.db
      .query("expenses")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return await Promise.all(
      expenses.map(async (e) => ({ ...e, payer: publicProfile(await ctx.db.get(e.paidBy)) })),
    );
  },
});

// A member records what *they* paid; `paidBy` is no longer a client argument,
// so nobody can book a expense against someone else.
export const addExpense = mutation({
  args: {
    notionId: v.id("notions"),
    description: v.string(),
    amountCents: v.number(),
  },
  handler: async (ctx, args) => {
    const paidBy = await requireMember(ctx, args.notionId);
    const description = args.description.trim();
    if (!description) throw new Error("Description is required");
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new Error("Amount must be a positive integer number of cents");
    }
    return await ctx.db.insert("expenses", {
      notionId: args.notionId,
      paidBy,
      description,
      amountCents: args.amountCents,
      createdAt: Date.now(),
    });
  },
});
