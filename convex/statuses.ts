import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { haversineMeters } from "./geo";
import { publicProfile, requireUserId } from "./identity";

// A status counts as stale after this long with no re-broadcast.
const STALE_MS = 30 * 60 * 1000;

export const broadcast = mutation({
  args: {
    mood: v.string(),
    freeText: v.string(),
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db
      .query("statuses")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    const row = {
      userId,
      mood: args.mood,
      freeText: args.freeText,
      lat: args.lat,
      lng: args.lng,
      radiusMeters: args.radiusMeters,
      lastSeenAt: Date.now(),
      active: true,
    };

    if (existing) {
      await ctx.db.patch(existing._id, row);
      return existing._id;
    }
    return await ctx.db.insert("statuses", row);
  },
});

export const clear = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db
      .query("statuses")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (existing) await ctx.db.patch(existing._id, { active: false });
  },
});

// Plain bounding-box + haversine filter, not the geospatial component —
// see plan.md §6 for why that's deferred. The caller is always excluded from
// their own results, so `excludeUserId` is no longer a client argument.
export const nearby = query({
  args: {
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const viewerId = await requireUserId(ctx);
    const cutoff = Date.now() - STALE_MS;
    const active = await ctx.db
      .query("statuses")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();

    const withinRange = active.filter(
      (s) =>
        (s.isDemo || s.lastSeenAt >= cutoff) &&
        s.userId !== viewerId &&
        haversineMeters(args.lat, args.lng, s.lat, s.lng) <= args.radiusMeters,
    );

    const limited = withinRange.slice(0, args.limit ?? 50);

    return await Promise.all(
      limited.map(async (s) => ({
        status: s,
        user: publicProfile(await ctx.db.get(s.userId)),
      })),
    );
  },
});
