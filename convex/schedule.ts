import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

export const proposeSlot = mutation({
  args: {
    notionId: v.id("notions"),
    label: v.string(),
    startTime: v.number(),
    proposedBy: v.id("users"),
  },
  handler: async (ctx, args) => {
    const label = args.label.trim();
    if (!label) return null;
    return await ctx.db.insert("scheduleSlots", {
      notionId: args.notionId,
      label,
      startTime: args.startTime,
      proposedBy: args.proposedBy,
      createdAt: Date.now(),
    });
  },
});

export const pickSlot = mutation({
  args: { slotId: v.id("scheduleSlots"), userId: v.id("users") },
  handler: async (ctx, { slotId, userId }) => {
    const existing = await ctx.db
      .query("schedulePicks")
      .withIndex("by_slot_and_user", (q) => q.eq("slotId", slotId).eq("userId", userId))
      .unique();

    if (existing) {
      await ctx.db.delete(existing._id);
      return { picked: false };
    }

    await ctx.db.insert("schedulePicks", { slotId, userId });
    return { picked: true };
  },
});

export const listForNotion = query({
  args: { notionId: v.id("notions"), userId: v.optional(v.id("users")) },
  handler: async (ctx, { notionId, userId }) => {
    const slots = await ctx.db
      .query("scheduleSlots")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    const withPicks = await Promise.all(
      slots.map(async (slot) => {
        const picks = await ctx.db
          .query("schedulePicks")
          .withIndex("by_slot", (q) => q.eq("slotId", slot._id))
          .collect();

        return {
          ...slot,
          pickCount: picks.length,
          pickedByMe: userId ? picks.some((p) => p.userId === userId) : false,
        };
      }),
    );

    return withPicks.sort((a, b) => a.startTime - b.startTime);
  },
});
