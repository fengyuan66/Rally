import { action, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireUserId } from "./identity";

const point = v.object({ lat: v.number(), lng: v.number() });
const walkingRoute = v.object({
  coordinates: v.array(v.array(v.number())),
  distanceMeters: v.number(),
  durationSeconds: v.number(),
});

export type WalkingRoute = {
  coordinates: number[][];
  distanceMeters: number;
  durationSeconds: number;
};

// A pedestrian route doesn't change with traffic, so a cached one stays good
// for a long time. See the `walkingRoutes` table in convex/schema.ts.
const WALKING_ROUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
// ~35m grid: 1e-3° latitude ≈ 111m, so 3.15e-4° ≈ 35m. Longitude cells are the
// same in degrees, i.e. a bit finer in metres away from the equator — fine, the
// provider snaps each endpoint to the nearest path regardless.
const WALKING_CACHE_GRID_DEG = 0.000315;

/**
 * Quantizes an ordered waypoint list to the cache grid. Two requests whose
 * every waypoint lands in the same cell share a cache row, so a user re-tapping
 * the same Notion — or several nearby users tapping it — reuse one provider call.
 */
function walkingCacheKey(waypoints: { lat: number; lng: number }[]): string {
  const cell = (n: number) => Math.round(n / WALKING_CACHE_GRID_DEG);
  return waypoints.map((p) => `${cell(p.lat)}_${cell(p.lng)}`).join(";");
}

/**
 * Fetch a pedestrian route from openrouteservice through an ordered list of
 * waypoints (length >= 2 - a plain two-point trip is just the shortest case).
 * Kept outside the public action so creation flows can use the exact same
 * calculation before they write a Notion.
 */
export async function getWalkingRoute(waypoints: { lat: number; lng: number }[]): Promise<WalkingRoute> {
  if (waypoints.length < 2) {
    throw new Error("Walking directions need at least two points.");
  }
  const apiKey = process.env.ORS_API_KEY;
  if (!apiKey) {
    throw new Error("Walking directions are not configured. Add ORS_API_KEY to this Convex deployment.");
  }

  const response = await fetch("https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson", {
    method: "POST",
    headers: { Authorization: apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ coordinates: waypoints.map((p) => [p.lng, p.lat]) }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Walking directions failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }

  const payload: unknown = await response.json();
  const feature =
    typeof payload === "object" && payload !== null &&
    "features" in payload && Array.isArray(payload.features)
      ? payload.features[0]
      : null;
  const geometry = feature && typeof feature === "object" && "geometry" in feature ? feature.geometry : null;
  const properties = feature && typeof feature === "object" && "properties" in feature ? feature.properties : null;
  const summary = properties && typeof properties === "object" && "summary" in properties ? properties.summary : null;
  const coordinates = geometry && typeof geometry === "object" && "coordinates" in geometry ? geometry.coordinates : null;
  const distance = summary && typeof summary === "object" && "distance" in summary ? summary.distance : null;
  const duration = summary && typeof summary === "object" && "duration" in summary ? summary.duration : null;

  if (
    !Array.isArray(coordinates) || coordinates.length < 2 ||
    !coordinates.every((coordinate) => Array.isArray(coordinate) && coordinate.length >= 2 && coordinate.every((value) => typeof value === "number")) ||
    typeof distance !== "number" || typeof duration !== "number"
  ) {
    throw new Error("Walking directions returned an invalid route.");
  }

  return { coordinates, distanceMeters: Math.round(distance), durationSeconds: Math.round(duration) };
}

// Actions can't touch ctx.db, so the cache is read/written through these two
// internal functions.
export const lookupCache = internalQuery({
  args: { key: v.string() },
  returns: v.union(walkingRoute, v.null()),
  handler: async (ctx, { key }) => {
    // `.first()` rather than `.unique()`: two concurrent misses can both insert
    // the same key (inserts don't conflict under OCC), so tolerate a rare dup.
    const row = await ctx.db
      .query("walkingRoutes")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    if (!row || Date.now() - row.refreshedAt > WALKING_ROUTE_TTL_MS) return null;
    return {
      coordinates: row.coordinates,
      distanceMeters: row.distanceMeters,
      durationSeconds: row.durationSeconds,
    };
  },
});

export const writeCache = internalMutation({
  args: {
    key: v.string(),
    coordinates: v.array(v.array(v.number())),
    distanceMeters: v.number(),
    durationSeconds: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("walkingRoutes")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
    const fields = {
      coordinates: args.coordinates,
      distanceMeters: args.distanceMeters,
      durationSeconds: args.durationSeconds,
      refreshedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert("walkingRoutes", { key: args.key, ...fields });
    }
  },
});

/**
 * Cache-aware wrapper around `getWalkingRoute` for actions: returns a fresh
 * cache hit when one exists, otherwise calls the provider once and writes the
 * result through. Every action-side caller should use this instead of
 * `getWalkingRoute` directly so no provider call is ever repeated needlessly.
 */
export async function getWalkingRouteCached(
  ctx: ActionCtx,
  waypoints: { lat: number; lng: number }[],
): Promise<WalkingRoute> {
  if (waypoints.length < 2) {
    throw new Error("Walking directions need at least two points.");
  }
  const key = walkingCacheKey(waypoints);
  const cached = await ctx.runQuery(internal.walking.lookupCache, { key });
  if (cached) return cached;
  const fresh = await getWalkingRoute(waypoints);
  await ctx.runMutation(internal.walking.writeCache, { key, ...fresh });
  return fresh;
}

/**
 * Returns an actual pedestrian path, distance, and ETA for a signed-in user.
 * Accepts either the original two-point `from`/`to` shape or a `waypoints`
 * array (CM2/CM3 - auto-route and drawn-route snapping route N points in one
 * ORS request instead of stitching separate two-point calls together).
 */
export const route = action({
  args: { from: v.optional(point), to: v.optional(point), waypoints: v.optional(v.array(point)) },
  returns: walkingRoute,
  handler: async (ctx, args): Promise<WalkingRoute> => {
    await requireUserId(ctx);
    const waypoints = args.waypoints ?? (args.from && args.to ? [args.from, args.to] : null);
    if (!waypoints) throw new Error("Provide either from/to or waypoints.");
    return await getWalkingRouteCached(ctx, waypoints);
  },
});
