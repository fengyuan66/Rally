import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { tileKeyAt } from "../lib/placeTiles";

// Server half of the bulk places import (DOCUMENTATION/places-data.md section
// 4). scripts/places/import.ts does the heavy work outside Convex: it reads the
// Overture release, compares it with `existingInTiles`, and loads only the
// differences into `placesStaging`. `merge` then applies them. Everything here
// is internal: it is run with the deployment's own credentials, never a client.

const MERGE_BATCH = 300;
const BACKFILL_BATCH = 500;
const MAX_ROWS_PER_TILE = 8_000;
/** Rank for rows from the older Overpass fetch, which carry no quality signal. */
export const DEFAULT_PLACE_RANK = 40;

const existingPlace = v.object({
  _id: v.id("places"),
  source: v.string(),
  sourceId: v.string(),
  name: v.string(),
  category: v.string(),
  lat: v.number(),
  lng: v.number(),
  region: v.optional(v.string()),
  hash: v.optional(v.string()),
  missingRelease: v.optional(v.string()),
});

/** What the deployment already holds in a few tile12 tiles. */
export const existingInTiles = internalQuery({
  args: { tiles: v.array(v.string()) },
  returns: v.array(existingPlace),
  handler: async (ctx, { tiles }) => {
    const out = [];
    for (const tile of tiles) {
      const rows = await ctx.db
        .query("places")
        .withIndex("by_tile12_and_rank", (q) => q.eq("tile12", tile))
        .take(MAX_ROWS_PER_TILE);
      // Silently missing rows would look like brand-new places to the script.
      if (rows.length === MAX_ROWS_PER_TILE) throw new Error(`Tile ${tile} is over the row cap.`);
      for (const p of rows) {
        out.push({
          _id: p._id,
          source: p.source,
          sourceId: p.sourceId,
          name: p.name,
          category: p.category,
          lat: p.lat,
          lng: p.lng,
          region: p.region,
          hash: p.hash,
          missingRelease: p.missingRelease,
        });
      }
    }
    return out;
  },
});

const mergeCounts = v.object({
  inserted: v.number(),
  updated: v.number(),
  missing: v.number(),
  retired: v.number(),
});
type MergeCounts = typeof mergeCounts.type;

/** Applies and removes one batch of staged changes, in one transaction. */
export const mergeBatch = internalMutation({
  args: { region: v.string(), release: v.string() },
  returns: v.object({ done: v.boolean(), counts: mergeCounts }),
  handler: async (ctx, { region, release }) => {
    const staged = await ctx.db.query("placesStaging").take(MERGE_BATCH);
    const counts: MergeCounts = { inserted: 0, updated: 0, missing: 0, retired: 0 };
    const now = Date.now();

    for (const change of staged) {
      const { place } = change;
      if (change.op === "upsert" && place) {
        // The key lookup also revives a retired row, which `existingInTiles`
        // cannot see because retiring clears its tiles.
        const existingId =
          change.existingId ??
          (
            await ctx.db
              .query("places")
              .withIndex("by_source_and_source_id", (q) =>
                q.eq("source", place.source).eq("sourceId", place.sourceId),
              )
              .unique()
          )?._id;
        const fields = {
          ...place,
          // Spelled out so a value the source dropped is cleared, not kept.
          address: place.address,
          website: place.website,
          phone: place.phone,
          tile12: tileKeyAt(place.lat, place.lng, 12),
          tile15: tileKeyAt(place.lat, place.lng, 15),
          region,
          release,
          refreshedAt: now,
          missingRelease: undefined,
          status: undefined,
        };
        if (existingId) {
          await ctx.db.patch("places", existingId, fields);
          counts.updated++;
        } else {
          await ctx.db.insert("places", fields);
          counts.inserted++;
        }
      } else if (change.op === "missing" && change.existingId) {
        await ctx.db.patch("places", change.existingId, { missingRelease: release });
        counts.missing++;
      } else if (change.op === "retire" && change.existingId) {
        await ctx.db.patch("places", change.existingId, {
          status: "retired",
          tile12: undefined,
          tile15: undefined,
          // Forget the fingerprint so a comeback is always written in full.
          hash: undefined,
        });
        counts.retired++;
      }
      await ctx.db.delete("placesStaging", change._id);
    }
    return { done: staged.length < MERGE_BATCH, counts };
  },
});

export const finishRegion = internalMutation({
  args: { region: v.string(), release: v.string(), placeCount: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = { ...args, importedAt: Date.now() };
    const existing = await ctx.db
      .query("placeRegions")
      .withIndex("by_region", (q) => q.eq("region", args.region))
      .unique();
    if (existing) await ctx.db.patch("placeRegions", existing._id, row);
    else await ctx.db.insert("placeRegions", row);
    return null;
  },
});

/**
 * Applies everything staged for one region. Safe to run again if it is
 * interrupted: finished batches have already left the staging table.
 */
export const merge = internalAction({
  args: { region: v.string(), release: v.string(), placeCount: v.number() },
  returns: mergeCounts,
  handler: async (ctx, { region, release, placeCount }): Promise<MergeCounts> => {
    const total: MergeCounts = { inserted: 0, updated: 0, missing: 0, retired: 0 };
    for (;;) {
      const { done, counts }: { done: boolean; counts: MergeCounts } = await ctx.runMutation(
        internal.placesImport.mergeBatch,
        { region, release },
      );
      for (const key of Object.keys(total) as (keyof MergeCounts)[]) total[key] += counts[key];
      if (done) break;
    }
    await ctx.runMutation(internal.placesImport.finishRegion, { region, release, placeCount });
    return total;
  },
});

/**
 * One-off: gives rows cached before tiles existed their tiles and a rank, so
 * the tile queries can see them. Reschedules itself until the table is done.
 */
export const backfillTiles = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .paginate({ numItems: BACKFILL_BATCH, cursor: cursor ?? null });
    for (const p of page) {
      if (p.tile12 || p.status === "retired") continue;
      await ctx.db.patch("places", p._id, {
        tile12: tileKeyAt(p.lat, p.lng, 12),
        tile15: tileKeyAt(p.lat, p.lng, 15),
        rank: p.rank ?? DEFAULT_PLACE_RANK,
      });
    }
    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.placesImport.backfillTiles, { cursor: continueCursor });
    }
    return null;
  },
});
