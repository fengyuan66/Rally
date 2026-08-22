import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { publicProfile, requireMember } from "./identity";

export const listForNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const items = await ctx.db
      .query("equipmentItems")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return await Promise.all(
      items.map(async (item) => ({
        ...item,
        addedByUser: publicProfile(await ctx.db.get(item.addedBy)),
        checkedByUser: item.checkedBy ? publicProfile(await ctx.db.get(item.checkedBy)) : null,
      })),
    );
  },
});

export const addItem = mutation({
  args: { notionId: v.id("notions"), label: v.string() },
  handler: async (ctx, args) => {
    const addedBy = await requireMember(ctx, args.notionId);
    const label = args.label.trim();
    if (!label) return null;
    return await ctx.db.insert("equipmentItems", {
      notionId: args.notionId,
      label,
      addedBy,
    });
  },
});

export const toggleChecked = mutation({
  args: { itemId: v.id("equipmentItems") },
  handler: async (ctx, { itemId }) => {
    const item = await ctx.db.get(itemId);
    if (!item) throw new Error("Item not found");
    const userId = await requireMember(ctx, item.notionId);

    if (item.checkedBy === userId) {
      // Same user toggling off — they're no longer bringing it.
      await ctx.db.patch(itemId, { checkedBy: undefined });
    } else {
      // Unset, or claimed by someone else — take it over.
      await ctx.db.patch(itemId, { checkedBy: userId });
    }
  },
});

export const removeItem = mutation({
  args: { itemId: v.id("equipmentItems") },
  handler: async (ctx, { itemId }) => {
    const item = await ctx.db.get(itemId);
    if (!item) return;
    await requireMember(ctx, item.notionId);
    await ctx.db.delete(itemId);
  },
});
