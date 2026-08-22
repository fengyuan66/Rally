import { action, internalMutation, internalQuery, query } from "./_generated/server";
import { Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import { haversineMeters } from "./geo";
import {
  MAX_OVERPASS_RADIUS_METERS,
  MAX_PLACE_DISPLAY_RADIUS_METERS,
  OVERPASS_ENDPOINTS,
  PLACE_CACHE_TTL_MS,
  PLACE_EMPTY_CACHE_TTL_MS,
  addressFromTags,
  buildOverpassQuery,
  categoriesForMood,
  categoryForTags,
  placeFetchCellKey,
} from "../lib/places";

// Real place data, cached from OpenStreetMap. Two halves:
//   ensureNearby — an action that talks to Overpass and fills the cache.
//   nearby       — a plain reactive query over the cache, mood-filtered.
// Callers run ensureNearby once when the location changes, then read
// `nearby` as often as they like.

const DEG_LAT_METERS = 111_320;

export const nearby = query({
  args: {
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    mood: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // This is a local-cache query, not a provider request. It can therefore
    // cover the larger map area assembled from multiple cached tiles.
    const radius = Math.min(args.radiusMeters, MAX_PLACE_DISPLAY_RADIUS_METERS);
    const latPad = radius / DEG_LAT_METERS;
    const rows = await ctx.db
      .query("places")
      .withIndex("by_lat", (q) => q.gte("lat", args.lat - latPad).lte("lat", args.lat + latPad))
      .take(3_000);

    const allowed = new Set(
      args.mood ? categoriesForMood(args.mood).map((c) => c.id) : [],
    );

    return rows
      .filter((p) => allowed.size === 0 || allowed.has(p.category))
      .map((p) => ({
        ...p,
        distanceMeters: Math.round(haversineMeters(args.lat, args.lng, p.lat, p.lng)),
      }))
      .filter((p) => p.distanceMeters <= radius)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, args.limit ?? 40);
  },
});

export const fetchState = internalQuery({
  args: { cellKey: v.string() },
  returns: v.union(v.null(), v.object({ fetchedAt: v.number(), placeCount: v.number() })),
  handler: async (ctx, { cellKey }) => {
    const row = await ctx.db
      .query("placeFetches")
      .withIndex("by_cell_key", (q) => q.eq("cellKey", cellKey))
      .unique();
    return row ? { fetchedAt: row.fetchedAt, placeCount: row.placeCount } : null;
  },
});

const placeInput = v.object({
  sourceId: v.string(),
  name: v.string(),
  category: v.string(),
  lat: v.number(),
  lng: v.number(),
  address: v.optional(v.string()),
  website: v.optional(v.string()),
  openingHours: v.optional(v.string()),
});

export const savePlaces = internalMutation({
  args: {
    cellKey: v.string(),
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    places: v.array(placeInput),
  },
  returns: v.object({ inserted: v.number(), updated: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    let inserted = 0;
    let updated = 0;

    for (const place of args.places) {
      const existing = await ctx.db
        .query("places")
        .withIndex("by_source_and_source_id", (q) =>
          q.eq("source", "osm").eq("sourceId", place.sourceId),
        )
        .unique();
      const row = { source: "osm" as const, ...place, refreshedAt: now };
      if (existing) {
        await ctx.db.patch(existing._id, row);
        updated++;
      } else {
        await ctx.db.insert("places", row);
        inserted++;
      }
    }

    const fetchRow = {
      cellKey: args.cellKey,
      lat: args.lat,
      lng: args.lng,
      radiusMeters: args.radiusMeters,
      placeCount: args.places.length,
      fetchedAt: now,
    };
    const existingFetch = await ctx.db
      .query("placeFetches")
      .withIndex("by_cell_key", (q) => q.eq("cellKey", args.cellKey))
      .unique();
    if (existingFetch) await ctx.db.patch(existingFetch._id, fetchRow);
    else await ctx.db.insert("placeFetches", fetchRow);

    return { inserted, updated };
  },
});

interface EnsureResult {
  cached: boolean;
  fetched: number;
  inserted: number;
  updated: number;
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

// Overpass answers 406 to a raw text/plain body — the query has to be
// form-encoded as `data=`, and the endpoint wants a real User-Agent.
// Mirrors are tried in order; 429/504 ("too busy") and network failures
// both fall through to the next one.
async function queryOverpass(body: string): Promise<{ elements?: OverpassElement[] }> {
  const endpoints = process.env.OVERPASS_URL
    ? [process.env.OVERPASS_URL]
    : OVERPASS_ENDPOINTS;
  let lastError = "no endpoints configured";

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "Rally/0.1 (group activity app; contact via repo)",
        },
        body: new URLSearchParams({ data: body }).toString(),
      });
      if (!response.ok) {
        lastError = `${endpoint} -> ${response.status} ${(await response.text()).slice(0, 200)}`;
        continue;
      }
      return await response.json();
    } catch (error) {
      lastError = `${endpoint} -> ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  throw new Error(`Every Overpass endpoint failed. Last: ${lastError}`);
}

// Fills the cache for one area. Safe to call on every location change:
// a cell fetched within the TTL returns immediately without a network hit.
export const ensureNearby = action({
  args: {
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    cached: v.boolean(),
    fetched: v.number(),
    inserted: v.number(),
    updated: v.number(),
  }),
  handler: async (ctx, args): Promise<EnsureResult> => {
    const radius = Math.min(args.radiusMeters, MAX_OVERPASS_RADIUS_METERS);
    const cellKey = placeFetchCellKey(args.lat, args.lng, radius);

    if (!args.force) {
      const state: { fetchedAt: number; placeCount: number } | null =
        await ctx.runQuery(internal.places.fetchState, { cellKey });
      const ttl = state && state.placeCount > 0 ? PLACE_CACHE_TTL_MS : PLACE_EMPTY_CACHE_TTL_MS;
      if (state && Date.now() - state.fetchedAt < ttl) {
        return { cached: true, fetched: state.placeCount, inserted: 0, updated: 0 };
      }
    }

    // Every category: the cache is shared across moods, so one fetch per
    // area serves every mood chip.
    const body = buildOverpassQuery({
      lat: args.lat,
      lng: args.lng,
      radiusMeters: radius,
      categories: categoriesForMood("surprise"),
    });

    const data = await queryOverpass(body);
    const seen = new Set<string>();
    const places: Infer<typeof placeInput>[] = [];
    for (const el of data.elements ?? []) {
      const tags = el.tags ?? {};
      const name = tags.name;
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      const category = categoryForTags(tags);
      if (!name || lat === undefined || lng === undefined || !category) continue;

      const sourceId = `${el.type}/${el.id}`;
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);

      places.push({
        sourceId,
        name,
        category: category.id,
        lat,
        lng,
        address: addressFromTags(tags),
        website: tags.website ?? tags["contact:website"],
        openingHours: tags.opening_hours,
      });
    }

    const saved: { inserted: number; updated: number } = await ctx.runMutation(
      internal.places.savePlaces,
      {
        cellKey,
        lat: args.lat,
        lng: args.lng,
        radiusMeters: radius,
        places,
      },
    );

    return { cached: false, fetched: places.length, ...saved };
  },
});
