/**
 * Bulk places import (DOCUMENTATION/places-data.md section 4).
 *
 *   npm run places:import -- --region victoria --dry-run
 *   npm run places:import -- --region victoria
 *
 * Reads one Overture Maps release for a region, maps it to Rally's categories,
 * compares it with what the deployment holds, and uploads only the differences.
 * Writes to whichever deployment the Convex CLI is configured for.
 *
 *   --region <id>     a lib/placeRegions.ts id (required)
 *   --release <id>    an Overture release; default is the latest
 *   --dry-run         write the result to .places/ and change nothing
 *   --force           upload even if the counts look wrong
 *   --prod            target the production deployment
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { PLACE_REGIONS, inBounds, type PlaceRegion } from "../../lib/placeRegions.ts";
import { tileKeysInRange, tileRange } from "../../lib/placeTiles.ts";
import { IGNORED_NAMES, OSM_CLASSES, OVERTURE_ROOTS } from "./categories.ts";
import {
  MAX_SHIFT,
  MIN_CONFIDENCE,
  comparePlaces,
  countBy,
  placesFromOsm,
  placesFromOverture,
  suspiciousShifts,
  type ExistingPlace,
  type OsmRow,
  type OvertureRow,
} from "./transform.ts";

const STAC_CATALOG = "https://stac.overturemaps.org/catalog.json";
const OUTPUT_DIR = ".places";
const CONVEX_CLI = join("node_modules", "convex", "bin", "main.js");
const TILES_PER_READ = 6;

// ---------------------------------------------------------------- Overture

async function latestRelease(): Promise<string> {
  const response = await fetch(STAC_CATALOG);
  if (!response.ok) throw new Error(`Could not read the Overture catalogue (${response.status}).`);
  const catalog = (await response.json()) as { latest?: unknown };
  if (typeof catalog.latest !== "string") throw new Error("The Overture catalogue names no latest release.");
  return catalog.latest;
}

async function rows<T>(db: DuckDBConnection, sql: string): Promise<T[]> {
  const reader = await db.runAndReadAll(sql);
  return reader.getRowObjectsJson() as T[];
}

const sqlList = (values: string[]) => values.map((value) => `'${value}'`).join(", ");

function inRegion({ bounds }: PlaceRegion) {
  return (
    `bbox.xmin >= ${bounds.west} and bbox.xmin < ${bounds.east} ` +
    `and bbox.ymin >= ${bounds.south} and bbox.ymin < ${bounds.north}`
  );
}

function releaseFiles(release: string, theme: string, type: string) {
  return `read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=${theme}/type=${type}/*')`;
}

async function readOverture(db: DuckDBConnection, region: PlaceRegion, release: string) {
  // Overture lists itself among the sources; only the real providers count.
  const providers = "list_filter(sources, lambda s: not s.dataset ilike 'overture%')";
  return await rows<OvertureRow>(
    db,
    `select id, names.primary as name, st_y(geometry) as lat, st_x(geometry) as lng, confidence,
            operating_status as status, taxonomy.hierarchy as hierarchy,
            list_filter(websites, lambda w: w ilike 'http%')[1] as website,
            phones[1] as phone,
            coalesce(len(socials), 0)::int as socials,
            addresses[1].freeform as street, addresses[1].locality as locality,
            list_distinct(list_transform(${providers}, lambda s: s.dataset)) as sources,
            ${providers}[1].license as license
     from ${releaseFiles(release, "places", "place")}
     where ${inRegion(region)}
       and names.primary is not null
       and confidence >= ${MIN_CONFIDENCE}
       and taxonomy.hierarchy[1] in (${sqlList(OVERTURE_ROOTS)})
       and coalesce(addresses[1].country, '${region.country}') = '${region.country}'`,
  );
}

async function readOsm(db: DuckDBConnection, region: PlaceRegion, release: string) {
  const parts = ["land_use", "infrastructure", "land"].map(
    (type) => `select sources[1].record_id as record_id, class,
                      case when class not in (${sqlList(IGNORED_NAMES)}) then names.primary end as name,
                      source_tags['sport'] as sport, source_tags['access'] as access, geometry
               from ${releaseFiles(release, "base", type)}
               where ${inRegion(region)} and class in (${sqlList(Object.keys(OSM_CLASSES))})`,
  );
  await db.run(`create or replace temp table osm as ${parts.join(" union all ")}`);
  // An unnamed court is named after the park around it, so find that here,
  // where the shapes are. The smallest enclosing park is the most specific.
  return await rows<OsmRow>(
    db,
    `with parks as (
       select name, geometry, st_area(geometry) as area from osm
       where class in ('park', 'nature_reserve') and name is not null
         and st_geometrytype(geometry)::varchar in ('POLYGON', 'MULTIPOLYGON')
     ), points as (
       select *, st_centroid(geometry) as center from osm
       where coalesce(access, '') not in ('private', 'no', 'customers')
     )
     select p.record_id, any_value(p.class) as class, any_value(p.name) as name, any_value(p.sport) as sport,
            any_value(st_y(p.center)) as lat, any_value(st_x(p.center)) as lng,
            -- Square degrees to hectares; only used to rank parks by size.
            any_value(st_area(p.geometry) * 1239200 * cos(radians(st_y(p.center)))) as hectares,
            arg_min(k.name, k.area) as park
     from points p
     left join parks k on p.name is null and st_contains(k.geometry, p.center)
     group by p.record_id`,
  );
}

// ---------------------------------------------------------------- Convex

/** Runs the Convex CLI without a shell, so JSON arguments need no quoting. */
function convex(args: string[], prod: boolean): string {
  return execFileSync(process.execPath, [CONVEX_CLI, ...args, ...(prod ? ["--prod"] : [])], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

function readExisting(region: PlaceRegion, prod: boolean): ExistingPlace[] {
  const tiles = tileKeysInRange(tileRange(region.bounds, 12));
  const found: ExistingPlace[] = [];
  for (let i = 0; i < tiles.length; i += TILES_PER_READ) {
    const args = JSON.stringify({ tiles: tiles.slice(i, i + TILES_PER_READ) });
    found.push(...(JSON.parse(convex(["run", "placesImport:existingInTiles", args], prod)) as ExistingPlace[]));
  }
  return found.filter((row) => inBounds(region.bounds, row.lat, row.lng));
}

// ---------------------------------------------------------------- main

async function main() {
  const { values: options } = parseArgs({
    options: {
      region: { type: "string" },
      release: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      prod: { type: "boolean", default: false },
    },
  });
  const region = PLACE_REGIONS.find((candidate) => candidate.id === options.region);
  if (!region) throw new Error(`--region must be one of: ${PLACE_REGIONS.map((r) => r.id).join(", ")}`);
  const release = options.release ?? (await latestRelease());
  // It goes into a file path and into SQL, so hold it to the shape Overture uses.
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release)) throw new Error(`Not an Overture release: ${release}`);
  console.log(`${region.label}, Overture ${release}${options["dry-run"] ? " (dry run)" : ""}`);

  const db = await (await DuckDBInstance.create()).connect();
  await db.run("install httpfs; load httpfs; install spatial; load spatial; set s3_region = 'us-west-2';");
  const overture = placesFromOverture(await readOverture(db, region, release));
  const osm = placesFromOsm(await readOsm(db, region, release));
  const incoming = [...overture.places, ...osm].filter((place) => inBounds(region.bounds, place.lat, place.lng));
  console.log(`Extracted ${incoming.length} places: ${overture.places.length} Overture, ${osm.length} OpenStreetMap`);
  const categories = [...countBy(incoming, (place) => place.category)].sort((a, b) => b[1] - a[1]);
  console.log(`  ${categories.map(([category, count]) => `${category} ${count}`).join(", ")}`);

  const existing = readExisting(region, options.prod);
  const { changes, unchanged, adopted } = comparePlaces(existing, incoming, overture.closedIds, release);
  const ops = countBy(changes, (change) => change.op);
  console.log(
    `Against ${existing.length} existing: ${unchanged} unchanged, ${ops.get("upsert") ?? 0} to write ` +
      `(${adopted} take over an old row), ${ops.get("missing") ?? 0} newly missing, ${ops.get("retire") ?? 0} to retire`,
  );

  const directory = join(OUTPUT_DIR, region.id, release);
  const changesFile = join(directory, "changes.jsonl");
  const toJsonLines = (items: unknown[]) => items.map((item) => JSON.stringify(item) + "\n").join("");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "places.jsonl"), toJsonLines(incoming));
  writeFileSync(changesFile, toJsonLines(changes));

  const problems = suspiciousShifts(existing, incoming);
  if (problems.length > 0) {
    console.error(`Counts look wrong (limit ${MAX_SHIFT * 100}%):\n  ${problems.join("\n  ")}`);
    if (!options.force && !options["dry-run"]) {
      throw new Error("Nothing was uploaded. Check the release, then rerun with --force if it is right.");
    }
  }
  if (options["dry-run"]) {
    console.log(`Dry run: nothing uploaded. See ${directory}`);
    return;
  }

  if (changes.length > 0) {
    const load = ["import", "--table", "placesStaging", "--replace", "--yes", "--format", "jsonLines", changesFile];
    convex(load, options.prod);
  }
  const args = JSON.stringify({ region: region.id, release, placeCount: incoming.length });
  const merged = convex(["run", "placesImport:merge", args], options.prod);
  console.log(`Merged: ${merged.trim().replace(/\s+/g, " ")}`);
}

await main();
