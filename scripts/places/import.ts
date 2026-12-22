/**
 * Bulk places import (DOCUMENTATION/places-data.md section 4).
 *
 *   npm run places:import -- --region victoria --dry-run
 *   npm run places:import -- --region all
 *
 * Reads one Overture Maps release for a region, maps it to Rally's categories,
 * compares it with what the deployment holds, and uploads only the differences.
 * Safe to run again after any failure. Exits with an error if a region fails.
 *
 *   --region <id>       a lib/placeRegions.ts id, or "all" for one after another
 *   --release <id>      an Overture release; default is the latest
 *   --rollback <id>     reload the saved snapshot of an earlier release instead
 *   --dry-run           write the result to .places/ and change nothing
 *   --force             upload even if the counts look wrong
 *   --prod              target the production deployment
 *
 * It writes to the deployment the Convex CLI is configured for. If
 * CONVEX_DEPLOY_KEY is set, the key alone decides that: see checkTarget.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { PLACE_REGIONS, inBounds, type PlaceRegion } from "../../lib/placeRegions.ts";
import { tileKey, tileRange } from "../../lib/placeTiles.ts";
import { extractRegion, latestRelease, type Extract } from "./overture.ts";
import {
  MAX_SHIFT,
  OSM_BASE_CATEGORIES,
  comparePlaces,
  countBy,
  suspiciousShifts,
  type ExistingPlace,
  type Place,
} from "./transform.ts";

const OUTPUT_DIR = ".places";
const CONVEX_CLI = join("node_modules", "convex", "bin", "main.js");

interface Options {
  release: string;
  rollback: boolean;
  dryRun: boolean;
  force: boolean;
  prod: boolean;
}

const toJsonLines = (items: unknown[]) => items.map((item) => JSON.stringify(item) + "\n").join("");

// ---------------------------------------------------------------- Convex

/**
 * With a deploy key in the environment the Convex CLI ignores --prod and writes
 * wherever the key points. Refuse unless the key and the flag agree, so a
 * production key can never be used by accident.
 */
function checkTarget(prod: boolean) {
  const key = process.env.CONVEX_DEPLOY_KEY || process.env.CONVEX_DEPLOYMENT_TOKEN;
  if (!key) return;
  const type = key.split(":")[0];
  if (type !== (prod ? "prod" : "dev")) {
    throw new Error(
      prod
        ? "--prod was given, but the deploy key in the environment is not a production key."
        : "The deploy key in the environment is not for a dev deployment. Add --prod if you mean production.",
    );
  }
}

/** Runs the Convex CLI without a shell, so JSON arguments need no quoting. */
function convex(args: string[], prod: boolean): string {
  try {
    return execFileSync(process.execPath, [CONVEX_CLI, ...args, ...(prod ? ["--prod"] : [])], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    });
  } catch {
    // The CLI has already printed why.
    throw new Error(`convex ${args[0]} ${args[0] === "run" ? args[1] : ""} failed.`);
  }
}

function run<T>(name: string, args: Record<string, unknown>, prod: boolean): T {
  const output = convex(["run", `placesImport:${name}`, JSON.stringify(args)], prod).trim();
  return (output ? JSON.parse(output) : null) as T;
}

function readExisting(region: PlaceRegion, prod: boolean): ExistingPlace[] {
  const { minX, maxX, minY, maxY } = tileRange(region.bounds, 12);
  // Keys are compared as text, so "999" would sort after "1000". Those rows are
  // beyond 68 degrees north or south.
  if (String(minY).length !== String(maxY).length) throw new Error(`${region.id} is too close to a pole.`);
  const found: ExistingPlace[] = [];
  for (let x = minX; x <= maxX; x++) {
    let cursor: string | null = null;
    do {
      const page: { rows: ExistingPlace[]; cursor: string | null } = run(
        "existingPage",
        { first: tileKey(x, minY), last: tileKey(x, maxY), cursor },
        prod,
      );
      found.push(...page.rows);
      cursor = page.cursor;
    } while (cursor !== null);
  }
  return found.filter((row) => inBounds(region.bounds, row.lat, row.lng));
}

async function readSnapshot(region: PlaceRegion, release: string, prod: boolean): Promise<Extract> {
  const saved = run<{ release: string; url: string | null }[]>("snapshots", { region: region.id }, prod);
  const url = saved.find((snapshot) => snapshot.release === release)?.url;
  if (!url) {
    throw new Error(`No snapshot of ${release}. Available: ${saved.map((s) => s.release).join(", ") || "none"}`);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download the snapshot (${response.status}).`);
  const lines = gunzipSync(Buffer.from(await response.arrayBuffer())).toString("utf8").trimEnd().split("\n");
  return { places: lines.map((line) => JSON.parse(line) as Place), closedIds: new Set(), venueIds: new Set() };
}

async function saveSnapshot(region: PlaceRegion, release: string, places: Place[], prod: boolean) {
  const response = await fetch(run<string>("snapshotUploadUrl", {}, prod), {
    method: "POST",
    headers: { "Content-Type": "application/gzip" },
    body: gzipSync(toJsonLines(places)),
  });
  if (!response.ok) throw new Error(`The import finished, but saving its snapshot failed (${response.status}).`);
  const { storageId } = (await response.json()) as { storageId: string };
  run("saveSnapshot", { region: region.id, release, storageId, placeCount: places.length }, prod);
}

// ---------------------------------------------------------------- one region

async function importRegion(region: PlaceRegion, { release, rollback, dryRun, force, prod }: Options) {
  const source = rollback ? "snapshot of Overture" : "Overture";
  console.log(`\n${region.label}, ${source} ${release}${dryRun ? " (dry run)" : ""}`);
  const { places, closedIds, venueIds } = await (rollback
    ? readSnapshot(region, release, prod)
    : extractRegion(region, release));
  const sources = countBy(places, (place) => place.source);
  console.log(
    `Read ${places.length} places: ${sources.get("overture") ?? 0} Overture, ${sources.get("osm") ?? 0} OpenStreetMap`,
  );
  const categories = [...countBy(places, (place) => place.category)].sort((a, b) => b[1] - a[1]);
  console.log(`  ${categories.map(([category, count]) => `${category} ${count}`).join(", ")}`);

  // Before reading what is there, so nothing can change it underneath us.
  const importId = randomUUID().slice(0, 8);
  if (!dryRun) run("begin", { importId, region: region.id, release }, prod);
  try {
    const existing = readExisting(region, prod);
    const { changes, unchanged, adopted } = comparePlaces(existing, places, closedIds, release);
    const ops = countBy(changes, (change) => change.op);
    console.log(
      `Against ${existing.length} existing: ${unchanged} unchanged, ${ops.get("upsert") ?? 0} to write ` +
        `(${adopted} take over an old row), ${ops.get("missing") ?? 0} newly missing, ${ops.get("retire") ?? 0} to retire`,
    );

    const directory = join(OUTPUT_DIR, region.id, release);
    const changesFile = join(directory, "changes.jsonl");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "places.jsonl"), toJsonLines(places));
    writeFileSync(changesFile, toJsonLines(changes.map((change) => ({ importId, ...change }))));

    // Half of a first import is not something to measure against, or a rerun
    // after a crash would look like a sudden jump.
    const covered = run<boolean>("isCovered", { region: region.id }, prod);
    // The first import with OpenStreetMap venues adds them all at once. That is
    // expected, so measure everything else that time.
    const venuesBefore = existing.some(
      (row) => row.region && row.source === "osm" && !OSM_BASE_CATEGORIES.has(row.category),
    );
    const measured = venuesBefore ? places : places.filter((place) => !venueIds.has(place.sourceId));
    if (!venuesBefore && venueIds.size > 0) {
      console.log(`First import with OpenStreetMap venues: the ${venueIds.size} added are left out of the count check.`);
    }
    // The same for the first import with every kind of shop (2026-12-21).
    // "grocery" only exists since then, so its absence marks an older import.
    const shopsBefore = existing.some((row) => row.region && row.category === "grocery");
    const comparable = <T extends { category: string }>(items: T[]) =>
      shopsBefore ? items : items.filter(({ category }) => category !== "shop" && category !== "grocery");
    if (!shopsBefore) console.log("First import with every kind of shop: shops are left out of the count check.");
    const problems = suspiciousShifts(covered ? comparable(existing) : [], comparable(measured));
    if (problems.length > 0) {
      console.error(`Counts look wrong (limit ${MAX_SHIFT * 100}%):\n  ${problems.join("\n  ")}`);
      if (!force && !dryRun) {
        throw new Error("Nothing was uploaded. Find out why, then rerun with --force if the release is right.");
      }
    }
    if (dryRun) {
      console.log(`Dry run: nothing uploaded. See ${directory}`);
      return;
    }

    if (changes.length > 0) {
      convex(["import", "--table", "placesStaging", "--replace", "--yes", "--format", "jsonLines", changesFile], prod);
    }
    const merged = run("merge", { importId, changeCount: changes.length, placeCount: places.length }, prod);
    console.log(`Merged: ${JSON.stringify(merged)}`);
  } catch (error) {
    // Also stops a merge that is still running on the server.
    if (!dryRun) {
      try {
        run("abandon", { importId }, prod);
      } catch {
        console.error("Could not release the import lock. It expires on its own in 15 minutes.");
      }
    }
    throw error;
  }
  if (!rollback) await saveSnapshot(region, release, places, prod);
}

// ---------------------------------------------------------------- main

async function main() {
  const { values } = parseArgs({
    options: {
      region: { type: "string" },
      release: { type: "string" },
      rollback: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      prod: { type: "boolean", default: false },
    },
  });
  const regions = PLACE_REGIONS.filter(({ id }) => values.region === "all" || values.region === id);
  if (regions.length === 0) {
    throw new Error(`--region must be one of: all, ${PLACE_REGIONS.map(({ id }) => id).join(", ")}`);
  }
  if (values.release && values.rollback) throw new Error("Use --release or --rollback, not both.");
  checkTarget(values.prod);
  const release = values.rollback ?? values.release ?? (await latestRelease());
  // It goes into a file path and into SQL, so hold it to the shape Overture uses.
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release)) throw new Error(`Not an Overture release: ${release}`);

  const failed: string[] = [];
  for (const region of regions) {
    try {
      await importRegion(region, {
        release,
        rollback: values.rollback !== undefined,
        dryRun: values["dry-run"],
        force: values.force,
        prod: values.prod,
      });
    } catch (error) {
      console.error(`${region.label} failed: ${error instanceof Error ? error.message : String(error)}`);
      failed.push(region.id);
    }
  }
  if (failed.length > 0) throw new Error(`Failed: ${failed.join(", ")}`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
