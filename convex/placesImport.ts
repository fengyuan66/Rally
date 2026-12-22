import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { tileKeyAt } from "../lib/placeTiles";

// Server half of the bulk places import (DOCUMENTATION/places-data.md section
// 4). scripts/places/import.ts does the heavy work outside Convex: it reads the
// Overture release, compares it with `existingPage`, and loads only the
// differences into `placesStaging`. `merge` then applies them. Everything here
// is internal: it is run with the deployment's own credentials, never a client.
//
// One import at a time: `begin` takes a lock, and every later step checks it.

const MERGE_BATCH = 300;
const BACKFILL_BATCH = 500;
// A Convex array holds at most 8,192 values and a query reads at most 16 MiB.
// A place is roughly 600 bytes, so this stays well under both.
const EXISTING_PAGE = 4_000;
// Long enough to read a region and load its changes; merging keeps renewing it.
const LOCK_MS = 15 * 60 * 1000;
const SNAPSHOTS_PER_REGION = 3;
/** Rank for rows from the retired live fetch, which carry no quality signal. */
const DEFAULT_PLACE_RANK = 40;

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

/**
 * One page of what the deployment already holds between two tile12 keys. The
 * script asks for one column of tiles at a time, whose keys sort together.
 */
export const existingPage = internalQuery({
  args: { first: v.string(), last: v.string(), cursor: v.union(v.string(), v.null()) },
  returns: v.object({ rows: v.array(existingPlace), cursor: v.union(v.string(), v.null()) }),
  handler: async (ctx, { first, last, cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("places")
      .withIndex("by_tile12_and_rank", (q) => q.gte("tile12", first).lte("tile12", last))
      .paginate({ numItems: EXISTING_PAGE, cursor });
    const rows = page.map((p) => ({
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
    }));
    return { rows, cursor: isDone ? null : continueCursor };
  },
});

/** Whether a region's import has ever finished here. */
export const isCovered = internalQuery({
  args: { region: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { region }) => {
    const row = await ctx.db
      .query("placeRegions")
      .withIndex("by_region", (q) => q.eq("region", region))
      .unique();
    return row !== null;
  },
});

/** Takes the import lock, or fails if another import holds it. */
export const begin = internalMutation({
  args: { importId: v.string(), region: v.string(), release: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const running = await ctx.db.query("placeImports").first();
    if (running && running.expiresAt > Date.now()) {
      throw new Error(
        `An import of ${running.region} is already running. If it was killed, its lock expires at ` +
          `${new Date(running.expiresAt).toISOString()}.`,
      );
    }
    if (running) await ctx.db.delete("placeImports", running._id);
    await ctx.db.insert("placeImports", { ...args, expiresAt: Date.now() + LOCK_MS });
    return null;
  },
});

/** Releases the lock after a failure. Does nothing if another import has it. */
export const abandon = internalMutation({
  args: { importId: v.string() },
  returns: v.null(),
  handler: async (ctx, { importId }) => {
    const lock = await ctx.db.query("placeImports").first();
    if (lock?.importId === importId) await ctx.db.delete("placeImports", lock._id);
    return null;
  },
});

/** The lock, if this import still holds it. Anything else must stop at once. */
async function requireLock(ctx: MutationCtx, importId: string) {
  const lock = await ctx.db.query("placeImports").first();
  if (lock?.importId !== importId) throw new Error("This import no longer holds the lock. Run it again.");
  return lock;
}

const mergeCounts = v.object({
  inserted: v.number(),
  updated: v.number(),
  missing: v.number(),
  retired: v.number(),
});
type MergeCounts = typeof mergeCounts.type;

/** Applies and removes one batch of staged changes, in one transaction. */
export const mergeBatch = internalMutation({
  args: { importId: v.string() },
  returns: v.object({ done: v.boolean(), counts: mergeCounts }),
  handler: async (ctx, { importId }) => {
    const lock = await requireLock(ctx, importId);
    await ctx.db.patch("placeImports", lock._id, { expiresAt: Date.now() + LOCK_MS });
    const { region, release } = lock;
    const staged = await ctx.db.query("placesStaging").take(MERGE_BATCH);
    const counts: MergeCounts = { inserted: 0, updated: 0, missing: 0, retired: 0 };
    const now = Date.now();

    for (const change of staged) {
      await ctx.db.delete("placesStaging", change._id);
      // Left over from an import that died. Its changes may be out of date.
      if (change.importId !== importId) continue;
      const { place } = change;
      if (change.op === "upsert" && place) {
        // The key lookup also revives a retired row, which `existingPage`
        // cannot see because retiring clears its tiles.
        const existingId =
          change.existingId ??
          (
            await ctx.db
              .query("places")
              .withIndex("by_source_and_source_id", (q) =>
                q.eq("source", place.source).eq("sourceId", place.sourceId),
              )
              // Not unique(): a retired row and the row that took over its place
              // can share a key.
              .first()
          )?._id;
        const fields = {
          ...place,
          // Spelled out so a value the source dropped is cleared, not kept.
          icon: place.icon,
          address: place.address,
          website: place.website,
          phone: place.phone,
          openingHours: place.openingHours,
          liquorHours: place.liquorHours,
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
    }
    return { done: staged.length < MERGE_BATCH, counts };
  },
});

/** Marks the region as covered and releases the lock, together. */
export const finishRegion = internalMutation({
  args: { importId: v.string(), placeCount: v.number() },
  returns: v.null(),
  handler: async (ctx, { importId, placeCount }) => {
    const lock = await requireLock(ctx, importId);
    await ctx.db.delete("placeImports", lock._id);
    const row = { region: lock.region, release: lock.release, placeCount, importedAt: Date.now() };
    const existing = await ctx.db
      .query("placeRegions")
      .withIndex("by_region", (q) => q.eq("region", lock.region))
      .unique();
    if (existing) await ctx.db.patch("placeRegions", existing._id, row);
    else await ctx.db.insert("placeRegions", row);
    return null;
  },
});

/**
 * Applies everything staged by one import. If it is interrupted, run the whole
 * import again: it compares afresh, so finished batches are not repeated. The
 * region only counts as covered once every change has been applied.
 */
export const merge = internalAction({
  args: { importId: v.string(), changeCount: v.number(), placeCount: v.number() },
  returns: mergeCounts,
  handler: async (ctx, { importId, changeCount, placeCount }): Promise<MergeCounts> => {
    const total: MergeCounts = { inserted: 0, updated: 0, missing: 0, retired: 0 };
    for (;;) {
      const { done, counts }: { done: boolean; counts: MergeCounts } = await ctx.runMutation(
        internal.placesImport.mergeBatch,
        { importId },
      );
      for (const key of Object.keys(total) as (keyof MergeCounts)[]) total[key] += counts[key];
      if (done) break;
    }
    const applied = Object.values(total).reduce((sum, count) => sum + count, 0);
    if (applied !== changeCount) {
      throw new Error(`Applied ${applied} of ${changeCount} changes. Run the import again.`);
    }
    await ctx.runMutation(internal.placesImport.finishRegion, { importId, placeCount });
    return total;
  },
});

// Snapshots live in Convex storage rather than as GitHub artifacts, because the
// repository is public. The script never prints the links these return.

export const snapshotUploadUrl = internalMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

/** Records an uploaded snapshot and drops all but the newest few. */
export const saveSnapshot = internalMutation({
  args: { region: v.string(), release: v.string(), storageId: v.id("_storage"), placeCount: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const saved = await ctx.db
      .query("placeSnapshots")
      .withIndex("by_region", (q) => q.eq("region", args.region))
      .order("desc")
      .take(50);
    const others = saved.filter((row) => row.release !== args.release);
    const replaced = saved.filter((row) => row.release === args.release);
    for (const row of [...replaced, ...others.slice(SNAPSHOTS_PER_REGION - 1)]) {
      await ctx.storage.delete(row.storageId);
      await ctx.db.delete("placeSnapshots", row._id);
    }
    await ctx.db.insert("placeSnapshots", args);
    return null;
  },
});

/** The releases a region can be rolled back to, newest first. */
export const snapshots = internalQuery({
  args: { region: v.string() },
  returns: v.array(v.object({ release: v.string(), placeCount: v.number(), url: v.union(v.string(), v.null()) })),
  handler: async (ctx, { region }) => {
    const rows = await ctx.db
      .query("placeSnapshots")
      .withIndex("by_region", (q) => q.eq("region", region))
      .order("desc")
      .take(50);
    return await Promise.all(
      rows.map(async ({ release, placeCount, storageId }) => ({
        release,
        placeCount,
        url: await ctx.storage.getUrl(storageId),
      })),
    );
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
