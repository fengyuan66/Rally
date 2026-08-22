import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { publicProfile, requireMember } from "./identity";

export const list = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return await Promise.all(
      messages.map(async (m) => ({ ...m, user: publicProfile(await ctx.db.get(m.userId)) })),
    );
  },
});

export const send = mutation({
  args: { notionId: v.id("notions"), body: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireMember(ctx, args.notionId);
    const body = args.body.trim();
    if (!body) return null;
    return await ctx.db.insert("messages", {
      notionId: args.notionId,
      userId,
      body,
      createdAt: Date.now(),
    });
  },
});
