import { action, internalQuery, mutation, MutationCtx, query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { joinRefusal, loadCircle } from "./access";
import { publicProfile, requireMember, requireUserId } from "./identity";
import { haversineMeters } from "./geo";
import { getWalkingRouteCached } from "./walking";
import { Doc, Id } from "./_generated/dataModel";

// Collaborative map pins and routes for a Notion's room map
// (DOCUMENTATION/collabmap.md, CM1-CM3). Any member can add/edit/delete any
// pin or route — same trust model as votes/tripItems, not owner-restricted.

const pinKind = v.union(
  v.literal("start"),
  v.literal("end"),
  v.literal("waypoint"),
  v.literal("custom"),
);
const point = v.object({ lat: v.number(), lng: v.number() });
const routeMode = v.union(v.literal("freedraw"), v.literal("drawn"), v.literal("auto"));

// A drawn/freedrawn route's loose end only counts as "at" a pin within this
// radius (CM2, DOCUMENTATION/collabmap.md) — snug enough that it doesn't
// silently attach to the wrong pin in a crowded area.
const PIN_PROXIMITY_METERS = 15;

// --- Pins (CM1) ---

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

    // A pin serving as the Notion's ENTER/EXIT point (collabmap.md CM5) must
    // not leave a dangling reference behind — clearing it falls the role back
    // to the Notion's base point, which is the unset default.
    const notion = await ctx.db.get(pin.notionId);
    if (notion) {
      const patch: Partial<Doc<"notions">> = {};
      if (notion.enterPinId === pinId) patch.enterPinId = undefined;
      if (notion.exitPinId === pinId) patch.exitPinId = undefined;
      if (Object.keys(patch).length > 0) await ctx.db.patch(pin.notionId, patch);
    }

    await ctx.db.delete(pinId);
  },
});

// --- Routes (CM2/CM3) ---

async function findNearbyPin(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  target: { lat: number; lng: number },
): Promise<Id<"mapPins"> | undefined> {
  const pins: Doc<"mapPins">[] = await ctx.db
    .query("mapPins")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  let closest: Doc<"mapPins"> | null = null;
  let closestDistance = Infinity;
  for (const pin of pins) {
    const distance = haversineMeters(pin.lat, pin.lng, target.lat, target.lng);
    if (distance <= PIN_PROXIMITY_METERS && distance < closestDistance) {
      closest = pin;
      closestDistance = distance;
    }
  }
  return closest?._id;
}

export const listRoutes = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    return await ctx.db
      .query("mapRoutes")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
  },
});

/**
 * Read-only preview of a Notion's map plan for the DISCOVERY map (collabmap.md
 * CM6): the pins and routes someone sees when they tap a Notion pin before
 * joining. Unlike listPins/listRoutes this does NOT require membership — but it
 * only reveals the plan for a Notion the caller could already discover (any
 * non-private one) or is a member of. A private Notion returns nothing to a
 * non-member. `enterPinId`/`exitPinId` ride along so the map can glow the
 * ENTER/EXIT points the same way the room does.
 */
export const previewFeatures = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireUserId(ctx);
    const notion = await ctx.db.get(notionId);
    if (!notion) return { pins: [], routes: [], enterPinId: null, exitPinId: null };

    const membership = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    const canSeePlan =
      membership !== null ||
      (notion.type !== "private" &&
        (await joinRefusal(ctx, await loadCircle(ctx, userId), notionId)) === null);
    if (!canSeePlan) return { pins: [], routes: [], enterPinId: null, exitPinId: null };

    const pins = await ctx.db
      .query("mapPins")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
    const routes = await ctx.db
      .query("mapRoutes")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return {
      pins: pins.map((p) => ({ id: p._id, kind: p.kind, lat: p.lat, lng: p.lng, label: p.label ?? null })),
      routes: routes.map((r) => ({
        id: r._id,
        mode: r.mode,
        coordinates: r.coordinates,
        distanceMeters: r.distanceMeters ?? null,
        durationSeconds: r.durationSeconds ?? null,
        label: r.label ?? null,
        color: r.color ?? null,
      })),
      enterPinId: notion.enterPinId ?? null,
      exitPinId: notion.exitPinId ?? null,
    };
  },
});

/**
 * Saves a route. Any member may add one — routes belong to the Notion, not
 * to whoever drew them (mirrors convex/votes.ts). When the caller doesn't
 * already know which pin a "drawn"/"freedraw" endpoint belongs to, this
 * looks for an existing mapPins row within PIN_PROXIMITY_METERS and links it.
 */
export const addRoute = mutation({
  args: {
    notionId: v.id("notions"),
    mode: routeMode,
    coordinates: v.array(point),
    startPinId: v.optional(v.id("mapPins")),
    endPinId: v.optional(v.id("mapPins")),
    distanceMeters: v.optional(v.number()),
    durationSeconds: v.optional(v.number()),
    label: v.optional(v.string()),
    color: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const createdBy = await requireMember(ctx, args.notionId);
    if (args.coordinates.length < 2) {
      throw new Error("A route needs at least two points");
    }

    const first = args.coordinates[0];
    const last = args.coordinates[args.coordinates.length - 1];
    const startPinId = args.startPinId ?? (await findNearbyPin(ctx, args.notionId, first));
    const endPinId = args.endPinId ?? (await findNearbyPin(ctx, args.notionId, last));

    return await ctx.db.insert("mapRoutes", {
      notionId: args.notionId,
      mode: args.mode,
      coordinates: args.coordinates,
      startPinId,
      endPinId,
      distanceMeters: args.distanceMeters,
      durationSeconds: args.durationSeconds,
      label: args.label,
      color: args.color,
      createdBy,
      createdAt: Date.now(),
    });
  },
});

export const deleteRoute = mutation({
  args: { routeId: v.id("mapRoutes") },
  handler: async (ctx, { routeId }) => {
    const routeDoc = await ctx.db.get(routeId);
    if (!routeDoc) throw new Error("Route not found");
    await requireMember(ctx, routeDoc.notionId);
    await ctx.db.delete(routeId);
  },
});

// Actions can't touch ctx.db, so membership for `snapRoute` below is checked
// through this internal query instead of calling requireMember directly.
export const assertMember = internalQuery({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    return null;
  },
});

/**
 * Road-snaps a click-drawn vertex list (CM2 "drawn" mode) by routing it
 * through the same ORS walking-directions call as an auto-route, just with
 * more than two waypoints. The raw vertices are never stored - only this
 * snapped geometry is.
 */
export const snapRoute = action({
  args: { notionId: v.id("notions"), waypoints: v.array(point) },
  returns: v.object({
    coordinates: v.array(point),
    distanceMeters: v.number(),
    durationSeconds: v.number(),
  }),
  handler: async (ctx, args) => {
    await requireUserId(ctx);
    await ctx.runQuery(internal.mapFeatures.assertMember, { notionId: args.notionId });
    if (args.waypoints.length < 2) {
      throw new Error("A route needs at least two points");
    }
    const snapped = await getWalkingRouteCached(ctx, args.waypoints);
    return {
      coordinates: snapped.coordinates.map(([lng, lat]) => ({ lat, lng })),
      distanceMeters: snapped.distanceMeters,
      durationSeconds: snapped.durationSeconds,
    };
  },
});
