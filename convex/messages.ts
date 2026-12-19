import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import { publicProfile, requireMember } from "./identity";

export const list = query({
  args: { notionId: v.id("notions"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { notionId, paginationOpts }) => {
    await requireMember(ctx, notionId);
    // Newest first, so the first page is the recent chat; the client reverses it.
    const result = await ctx.db
      .query("messages")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .order("desc")
      .paginate(paginationOpts);

    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (m) => ({ ...m, user: publicProfile(await ctx.db.get(m.userId)) })),
      ),
    };
  },
});

export const send = mutation({
  args: { notionId: v.id("notions"), body: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireMember(ctx, args.notionId);
    const body = args.body.trim();
    if (!body) return null;
    const messageId = await ctx.db.insert("messages", {
      notionId: args.notionId,
      userId,
      body,
      createdAt: Date.now(),
    });

    // Outside connections (plan.md §3.3, M5): if the owner turned on message
    // forwarding for a connected social app, push this message out. The network
    // call is done in a scheduled action so the chat write itself never blocks
    // on Discord. The cheap index read below keeps rooms with no connection
    // from scheduling anything.
    const connections = await ctx.db
      .query("notionConnections")
      .withIndex("by_notion", (q) => q.eq("notionId", args.notionId))
      .collect();
    if (connections.some((c) => c.forwardMessages)) {
      const author = publicProfile(await ctx.db.get(userId));
      await ctx.scheduler.runAfter(0, internal.connections.forwardMessage, {
        notionId: args.notionId,
        authorName: author?.name ?? "someone",
        body,
      });
    }
    return messageId;
  },
});
