import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireMember } from "./identity";

export const proposeSlot = mutation({
  args: {
    notionId: v.id("notions"),
    label: v.string(),
    startTime: v.number(),
  },
  handler: async (ctx, args) => {
    const proposedBy = await requireMember(ctx, args.notionId);
    const label = args.label.trim();
    if (!label) return null;
    return await ctx.db.insert("scheduleSlots", {
      notionId: args.notionId,
      label,
      startTime: args.startTime,
      proposedBy,
      createdAt: Date.now(),
    });
  },
});

export const pickSlot = mutation({
  args: { slotId: v.id("scheduleSlots") },
  handler: async (ctx, { slotId }) => {
    const slot = await ctx.db.get(slotId);
    if (!slot) throw new Error("Slot not found");
    const userId = await requireMember(ctx, slot.notionId);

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
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireMember(ctx, notionId);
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
          pickedByMe: picks.some((p) => p.userId === userId),
        };
      }),
    );

    return withPicks.sort((a, b) => a.startTime - b.startTime);
  },
});
