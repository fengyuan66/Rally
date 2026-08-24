import { action } from "./_generated/server";
import { v } from "convex/values";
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

  const response = await fetch("https://api.openrouteservice.org/v2/directions/foot-walking/geojson", {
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
    return await getWalkingRoute(waypoints);
  },
});
