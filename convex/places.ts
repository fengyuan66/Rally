import { action, internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { DEFAULT_PLACE_RANK } from "./placesImport";
import { placeRegionAt } from "../lib/placeRegions";
import {
  MAX_TILES_PER_VIEW,
  type TileLevel,
  tileCount,
  tileKey,
  tileKeyAt,
  tileKeysInRange,
  tileRange,
  tileSizeMeters,
  tileXY,
} from "../lib/placeTiles";
import {
  MAX_OVERPASS_RADIUS_METERS,
  MAX_PLACE_DISPLAY_RADIUS_METERS,
  MAX_PLACE_SEARCH_RADIUS_METERS,
  OVERPASS_ENDPOINTS,
  PLACE_CACHE_TTL_MS,
  PLACE_CATEGORIES,
  PLACE_EMPTY_CACHE_TTL_MS,
  addressFromTags,
  buildOverpassQuery,
  categoriesForMood,
  categoryForTags,
  placeFetchCellKey,
} from "../lib/places";

// Reads over the `places` table, plus the older live OpenStreetMap fetch.
//   inView / nearby / search — plain reactive queries.
//   ensureNearby — asks Overpass for areas the bulk import does not cover yet
//     (convex/placesImport.ts covers the rest) and does nothing elsewhere.

// Rows one map view reads, shared evenly between its tiles. Every new view
// spends this much database bandwidth, so it is also the cost dial.
const VIEW_MAX_PLACES = 500;
const MIN_PLACES_PER_TILE = 5;

const DEFAULT_NEARBY_LIMIT = 40;
const MAX_NEARBY_LIMIT = 400;
const NEARBY_PLACES_PER_TILE = 150;
// Rings of ~800 m tiles walked outward from the user before falling back to
// the best-ranked places of the wider area.
const NEARBY_MAX_RINGS = 5;
const NEARBY_FAR_PLACES_PER_TILE = 20;

const SEARCH_CANDIDATES = 120;
const SEARCH_MAX_RESULTS = 20;

const AMENITY_CATEGORIES = new Set(PLACE_CATEGORIES.filter((c) => c.amenity).map((c) => c.id));

/** Best-ranked places first in one tile. Retired rows have no tile. */
async function placesInTile(ctx: QueryCtx, level: TileLevel, key: string, limit: number) {
  const places = ctx.db.query("places");
  const ranked =
    level === 15
      ? places.withIndex("by_tile15_and_rank", (q) => q.eq("tile15", key))
      : places.withIndex("by_tile12_and_rank", (q) => q.eq("tile12", key));
  return await ranked.order("desc").take(limit);
}

/** The map's place layer: whole tiles in, most notable places out. */
export const inView = query({
  args: {
    level: v.union(v.literal(12), v.literal(15)),
    minX: v.number(),
    maxX: v.number(),
    minY: v.number(),
    maxY: v.number(),
  },
  handler: async (ctx, range) => {
    const count = tileCount(range);
    if (!(count > 0 && count <= MAX_TILES_PER_VIEW)) return [];
    const perTile = Math.max(MIN_PLACES_PER_TILE, Math.ceil(VIEW_MAX_PLACES / count));
    const tiles = await Promise.all(
      tileKeysInRange(range).map((key) => placesInTile(ctx, range.level, key, perTile)),
    );
    return tiles
      .flat()
      .map((p) => ({
        _id: p._id,
        source: p.source,
        name: p.name,
        category: p.category,
        lat: p.lat,
        lng: p.lng,
        rank: p.rank ?? 0,
        address: p.address,
        website: p.website,
        phone: p.phone,
        openingHours: p.openingHours,
      }));
  },
});

/** Somewhere to meet, closest first. Amenities such as washrooms are left out. */
export const nearby = query({
  args: {
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    mood: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const radius = Math.min(args.radiusMeters, MAX_PLACE_DISPLAY_RADIUS_METERS);
    const limit = Math.min(args.limit ?? DEFAULT_NEARBY_LIMIT, MAX_NEARBY_LIMIT);
    const allowed = new Set(categoriesForMood(args.mood ?? "surprise").map((c) => c.id));
    const found = new Map<Id<"places">, Doc<"places"> & { distanceMeters: number }>();
    const collect = (rows: Doc<"places">[]) => {
      for (const p of rows) {
        if (!allowed.has(p.category)) continue;
        const distanceMeters = Math.round(haversineMeters(args.lat, args.lng, p.lat, p.lng));
        if (distanceMeters <= radius) found.set(p._id, { ...p, distanceMeters });
      }
    };

    const center = tileXY(args.lat, args.lng, 15);
    const tileMeters = tileSizeMeters(args.lat, 15);
    for (let ring = 0; ring <= NEARBY_MAX_RINGS; ring++) {
      // Nothing in this ring is closer than its inner edge.
      if ((ring - 1) * tileMeters > radius) break;
      const keys: string[] = [];
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) keys.push(tileKey(center.x + dx, center.y + dy));
        }
      }
      const tiles = await Promise.all(keys.map((key) => placesInTile(ctx, 15, key, NEARBY_PLACES_PER_TILE)));
      tiles.forEach(collect);
      // The next ring can still hold something closer than this ring's far
      // side, so only count what is nearer than anything left unread.
      const settled = [...found.values()].filter((p) => p.distanceMeters <= ring * tileMeters);
      if (settled.length >= limit) break;
    }

    if (found.size < limit && radius > NEARBY_MAX_RINGS * tileMeters) {
      const latPad = radius / 111_320;
      const lngPad = latPad / Math.cos((args.lat * Math.PI) / 180);
      const wide = tileRange(
        { south: args.lat - latPad, north: args.lat + latPad, west: args.lng - lngPad, east: args.lng + lngPad },
        12,
      );
      if (tileCount(wide) <= MAX_TILES_PER_VIEW * 2) {
        const tiles = await Promise.all(
          tileKeysInRange(wide).map((key) => placesInTile(ctx, 12, key, NEARBY_FAR_PLACES_PER_TILE)),
        );
        tiles.forEach(collect);
      }
    }

    return [...found.values()].sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, limit);
  },
});

/**
 * Finds a place by name anywhere in the caller's city: names matching the most
 * of what was typed first, and the closest first among those.
 */
export const search = query({
  args: { text: v.string(), lat: v.number(), lng: v.number() },
  handler: async (ctx, args) => {
    const text = args.text.trim().slice(0, 100);
    if (text.length < 2) return [];
    const region = placeRegionAt(args.lat, args.lng)?.id;
    const rows = await ctx.db
      .query("places")
      .withSearchIndex("search_name", (q) => {
        const byName = q.search("name", text);
        return region ? byName.eq("region", region) : byName;
      })
      .take(SEARCH_CANDIDATES);
    const words = text.toLowerCase().split(/\s+/);
    const matched = (name: string) => words.filter((word) => name.toLowerCase().includes(word)).length;
    return rows
      .filter((p) => p.status !== "retired" && !AMENITY_CATEGORIES.has(p.category))
      .map((p) => ({
        ...p,
        distanceMeters: Math.round(haversineMeters(args.lat, args.lng, p.lat, p.lng)),
      }))
      .filter((p) => p.distanceMeters <= MAX_PLACE_SEARCH_RADIUS_METERS)
      .sort((a, b) => matched(b.name) - matched(a.name) || a.distanceMeters - b.distanceMeters)
      .slice(0, SEARCH_MAX_RESULTS);
  },
});

/** The covered region a point is in, once that region's import has finished. */
async function importedRegionAt(ctx: QueryCtx, lat: number, lng: number) {
  const region = placeRegionAt(lat, lng);
  if (!region) return null;
  return await ctx.db
    .query("placeRegions")
    .withIndex("by_region", (q) => q.eq("region", region.id))
    .unique();
}

export const coverage = internalQuery({
  args: { lat: v.number(), lng: v.number() },
  returns: v.union(v.null(), v.object({ placeCount: v.number() })),
  handler: async (ctx, { lat, lng }) => {
    const imported = await importedRegionAt(ctx, lat, lng);
    return imported ? { placeCount: imported.placeCount } : null;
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

    // A fetch near a covered region's edge spills into it. The import owns
    // those places, so a second copy here would be a duplicate dot.
    const imported = new Set((await ctx.db.query("placeRegions").take(500)).map((r) => r.region));

    for (const place of args.places) {
      const region = placeRegionAt(place.lat, place.lng);
      if (region && imported.has(region.id)) continue;
      const existing = await ctx.db
        .query("places")
        .withIndex("by_source_and_source_id", (q) =>
          q.eq("source", "osm").eq("sourceId", place.sourceId),
        )
        .unique();
      const row = {
        source: "osm" as const,
        ...place,
        refreshedAt: now,
        license: "ODbL-1.0",
        tile12: tileKeyAt(place.lat, place.lng, 12),
        tile15: tileKeyAt(place.lat, place.lng, 15),
        rank: DEFAULT_PLACE_RANK,
      };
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
    const covered: { placeCount: number } | null = await ctx.runQuery(internal.places.coverage, {
      lat: args.lat,
      lng: args.lng,
    });
    if (covered) return { cached: true, fetched: covered.placeCount, inserted: 0, updated: 0 };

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
