import { query, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { placeRegionAt } from "../lib/placeRegions";
import {
  MAX_TILES_PER_VIEW,
  type TileLevel,
  tileCount,
  tileKey,
  tileKeysInRange,
  tileRange,
  tileSizeMeters,
  tileXY,
} from "../lib/placeTiles";
import {
  MAX_PLACE_DISPLAY_RADIUS_METERS,
  MAX_PLACE_SEARCH_RADIUS_METERS,
  PLACE_CATEGORIES,
  categoriesForMood,
} from "../lib/places";

// Reads over the `places` table: what the map, the place picker and the AI
// builder see. Nothing here fetches places. They arrive with the monthly bulk
// import (convex/placesImport.ts), so an area it does not cover stays empty.

// Rows one map view reads, shared evenly between its tiles. Every new view
// spends this much database bandwidth, so it is also the cost dial.
const VIEW_MAX_PLACES = 500;
const MIN_PLACES_PER_TILE = 5;
// Zoomed in this far, every place should show: downtown Victoria has over 700
// in one tile since shops joined (2026-12-21).
const CLOSE_VIEW_TILES = 4;
const CLOSE_VIEW_MAX_PLACES = 1500;

const DEFAULT_NEARBY_LIMIT = 40;
const MAX_NEARBY_LIMIT = 400;
const NEARBY_PLACES_PER_TILE = 150;
// The tiles right around the user, where a busy one holds hundreds.
const NEARBY_CLOSE_PLACES_PER_TILE = 400;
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
    const close = range.level === 15 && count <= CLOSE_VIEW_TILES;
    const budget = close ? CLOSE_VIEW_MAX_PLACES : VIEW_MAX_PLACES;
    const perTile = Math.max(MIN_PLACES_PER_TILE, Math.ceil(budget / count));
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
        icon: p.icon,
        lat: p.lat,
        lng: p.lng,
        rank: p.rank ?? 0,
        address: p.address,
        website: p.website,
        phone: p.phone,
        openingHours: p.openingHours,
        liquorHours: p.liquorHours,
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
      const perTile = ring <= 1 ? NEARBY_CLOSE_PLACES_PER_TILE : NEARBY_PLACES_PER_TILE;
      const tiles = await Promise.all(keys.map((key) => placesInTile(ctx, 15, key, perTile)));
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
    const region = (await importedRegionAt(ctx, args.lat, args.lng))?.region;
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
