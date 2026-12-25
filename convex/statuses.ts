import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { loadCircle, maySeeHand } from "./access";
import { haversineMeters, latBand } from "./geo";
import { publicProfile, requireUserId } from "./identity";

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
    const circle = await loadCircle(ctx, viewerId);
    // Read only the latitude band around the caller, not every active status.
    const band = latBand(args.lat, args.radiusMeters);
    const inBand = await ctx.db
      .query("statuses")
      .withIndex("by_active_and_lat", (q) =>
        q.eq("active", true).gte("lat", band.min).lte("lat", band.max),
      )
      .take(1000);

    // Nearest first, so the limit drops the farthest people.
    const nearest = inBand
      .filter((s) => s.userId !== viewerId)
      .map((s) => ({ s, distance: haversineMeters(args.lat, args.lng, s.lat, s.lng) }))
      .filter(({ distance }) => distance <= args.radiusMeters)
      .sort((a, b) => a.distance - b.distance)
      .map(({ s }) => s);

    // convex/access.ts decides who is shown, and whether a hand is still up. The
    // loop stops at the limit, so people it hides do not use up places.
    const shown = [];
    for (const s of nearest) {
      if (shown.length >= (args.limit ?? 50)) break;
      const user = await ctx.db.get(s.userId);
      if (!maySeeHand(circle, s, user)) continue;
      // Who the hand is open to, and the plan it is waiting on, stay private.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured off, deliberately dropped
      const { openTo: _openTo, openToUserIds: _list, loweredByNotionId: _plan, ...status } = s;
      shown.push({ status, user: publicProfile(user) });
    }
    return shown;
  },
});
