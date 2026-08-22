import { mutation, query, MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { publicProfile, requireMember, requireUserId } from "./identity";

// Radius of the check-in geofence ring around a Notion's place, in meters.
// map.md draws this same number as a circle on the map. 150 m is roughly a
// city block: close enough to mean "you are actually here", loose enough to
// survive the ~20-50 m error of a browser geolocation fix indoors.
export const CHECKIN_RADIUS_METERS = 150;

// Distances are rounded before they are written, so a stored row can never be
// used to narrow down where a user stood (plan.md section 5).
const DISTANCE_ROUNDING_METERS = 10;

/**
 * Creates the pending check-in row for a member, if one doesn't exist yet.
 * Called from `notions.join` and from the create path, so the row exists from
 * the moment someone is a member — no location is read here.
 */
export async function ensureCheckIn(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  userId: Id<"users">,
) {
  const existing = await ctx.db
    .query("checkIns")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
    .unique();
  if (existing) return existing._id;

  return await ctx.db.insert("checkIns", {
    notionId,
    userId,
    state: "pending",
    createdAt: Date.now(),
  });
}

/**
 * Flips every still-pending check-in to `no_show`. Called from `notions.close`:
 * the no-show decision in plan.md section 5 is settled when the Notion ends,
 * not on a timer, so a late arrival still counts as an arrival.
 */
export async function markNoShows(ctx: MutationCtx, notionId: Id<"notions">) {
  const rows = await ctx.db
    .query("checkIns")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();

  const now = Date.now();
  for (const row of rows) {
    if (row.state !== "pending") continue;
    await ctx.db.patch(row._id, { state: "no_show", resolvedAt: now });
  }
}

export const listForNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    // Who showed up is the room's business, so this is member-only, and it
    // returns public profiles rather than whole user docs (which now carry an
    // email address).
    await requireMember(ctx, notionId);
    const rows = await ctx.db
      .query("checkIns")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return await Promise.all(
      rows.map(async (row) => ({ ...row, user: publicProfile(await ctx.db.get(row.userId)) })),
    );
  },
});

/**
 * The check-in geofence for one Notion: where the ring sits and how wide it is.
 * The map reads this rather than hard-coding the radius on the client.
 */
export const geofence = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const notion = await ctx.db.get(notionId);
    if (!notion) return null;
    return {
      lat: notion.lat,
      lng: notion.lng,
      radiusMeters: CHECKIN_RADIUS_METERS,
      placeName: notion.placeName,
    };
  },
});

/**
 * The one location read in the whole check-in system. The client passes the
 * coordinates of a single `getCurrentPosition` call made when the user pressed
 * the button; this mutation turns them into a distance and writes only that.
 * The coordinates themselves are never stored.
 */
export const checkIn = mutation({
  args: {
    notionId: v.id("notions"),
    lat: v.number(),
    lng: v.number(),
  },
  handler: async (ctx, { notionId, lat, lng }) => {
    // You can only ever check yourself in: the caller comes from ctx.auth, and
    // requireMember proves they are in this room.
    const userId = await requireMember(ctx, notionId);
    const notion = await ctx.db.get(notionId);
    if (!notion) throw new Error("Notion not found");
    if (notion.state === "closed") throw new Error("This Notion is closed");

    const rowId = await ensureCheckIn(ctx, notionId, userId);
    const distance = haversineMeters(lat, lng, notion.lat, notion.lng);
    const rounded =
      Math.round(distance / DISTANCE_ROUNDING_METERS) * DISTANCE_ROUNDING_METERS;

    if (distance > CHECKIN_RADIUS_METERS) {
      // Too far. The row stays pending so the user can walk closer and retry;
      // the distance goes back in the return value only, not into the table.
      return { ok: false as const, distanceMeters: rounded, radiusMeters: CHECKIN_RADIUS_METERS };
    }

    await ctx.db.patch(rowId, {
      state: "arrived",
      resolvedAt: Date.now(),
      distanceMeters: rounded,
    });
    return { ok: true as const, distanceMeters: rounded, radiusMeters: CHECKIN_RADIUS_METERS };
  },
});

/**
 * The opt-out. A user who won't share a location says so explicitly, and the
 * room shows an unverified check-in rather than leaving them to become a
 * no-show by silence.
 */
export const declineLocation = mutation({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireMember(ctx, notionId);
    const rowId = await ensureCheckIn(ctx, notionId, userId);
    const row = await ctx.db.get(rowId);
    // An arrival already stands on its own; don't downgrade it.
    if (row?.state === "arrived") return;
    await ctx.db.patch(rowId, {
      state: "unverified",
      resolvedAt: Date.now(),
      distanceMeters: undefined,
    });
  },
});

/**
 * The caller's own lifetime check-in record, for the profile surface described
 * in plan.md section 5. A record the group reads — nothing in the app blocks a
 * join because of it. Scoped to the caller: one user's attendance history is
 * not something another user gets to enumerate.
 */
export const myHistory = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("checkIns")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    return {
      arrived: rows.filter((r) => r.state === "arrived").length,
      unverified: rows.filter((r) => r.state === "unverified").length,
      noShows: rows.filter((r) => r.state === "no_show").length,
    };
  },
});
