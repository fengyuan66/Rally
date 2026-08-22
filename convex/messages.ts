import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

export const list = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return await Promise.all(
      messages.map(async (m) => ({ ...m, user: await ctx.db.get(m.userId) })),
    );
  },
});

export const send = mutation({
  args: { notionId: v.id("notions"), userId: v.id("users"), body: v.string() },
  handler: async (ctx, args) => {
    const body = args.body.trim();
    if (!body) return null;
    return await ctx.db.insert("messages", {
      notionId: args.notionId,
      userId: args.userId,
      body,
      createdAt: Date.now(),
    });
  },
});
