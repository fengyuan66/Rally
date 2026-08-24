import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { publicProfile, requireMember } from "./identity";

// Collaborative map pins for a Notion's room map (collabmap.md CM1). Any
// member can add/edit/delete any pin — same trust model as votes/tripItems.

const pinKind = v.union(
  v.literal("start"),
  v.literal("end"),
  v.literal("waypoint"),
  v.literal("custom"),
);

export const listPins = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const pins = await ctx.db
      .query("mapPins")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return await Promise.all(
      pins.map(async (pin) => ({
        ...pin,
        createdByUser: publicProfile(await ctx.db.get(pin.createdBy)),
      })),
    );
  },
});

export const addPin = mutation({
  args: {
    notionId: v.id("notions"),
    kind: pinKind,
    lat: v.number(),
    lng: v.number(),
    label: v.optional(v.string()),
    placeId: v.optional(v.id("places")),
    color: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const createdBy = await requireMember(ctx, args.notionId);
    return await ctx.db.insert("mapPins", {
      notionId: args.notionId,
      kind: args.kind,
      lat: args.lat,
      lng: args.lng,
      label: args.label?.trim() || undefined,
      placeId: args.placeId,
      color: args.color,
      createdBy,
      createdAt: Date.now(),
    });
  },
});

export const updatePin = mutation({
  args: {
    pinId: v.id("mapPins"),
    kind: v.optional(pinKind),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    label: v.optional(v.string()),
    color: v.optional(v.string()),
  },
  handler: async (ctx, { pinId, ...patch }) => {
    const pin = await ctx.db.get(pinId);
    if (!pin) throw new Error("Pin not found");
    await requireMember(ctx, pin.notionId);

    const { label, ...rest } = patch;
    await ctx.db.patch(pinId, {
      ...rest,
      ...(label !== undefined ? { label: label.trim() || undefined } : {}),
    });
  },
});

export const deletePin = mutation({
  args: { pinId: v.id("mapPins") },
  handler: async (ctx, { pinId }) => {
    const pin = await ctx.db.get(pinId);
    if (!pin) return;
    await requireMember(ctx, pin.notionId);
    await ctx.db.delete(pinId);
  },
});
