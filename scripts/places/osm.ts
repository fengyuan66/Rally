// Reads OpenStreetMap venues (restaurants, cafes, gyms, museums...) from a
// Geofabrik extract, once per import. They fill the places Overture lacks and
// give opening hours to the ones it has (places-data.md, "Why places are
// missing"). Nothing here knows about Convex.
//
// Why an extract and not the Overpass API: the public Overpass servers were
// overloaded or broken on the day this was built (2026-12-20), and a monthly
// job that runs unattended cannot depend on them. Geofabrik publishes a fresh
// file every day for bulk use, and DuckDB reads it directly.
import { DuckDBInstance } from "@duckdb/node-api";
import { existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { inBounds, type PlaceRegion } from "../../lib/placeRegions.ts";
import { OSM_VENUE_TAGS } from "./categories.ts";
import type { OsmVenueRow } from "./transform.ts";

/** Outside the repository, which may sit in a synced folder: the file is over 1 GB. */
const CACHE_DIR = join(tmpdir(), "rally-places");
/** Geofabrik rebuilds daily, so a file this fresh is as good as a new one. */
const REUSE_HOURS = 20;
const USER_AGENT = "rally-places-import/1.0 (monthly bulk read)";

/** Tags kept from each element; the rest is never stored. */
const KEPT_TAGS = [
  ...Object.keys(OSM_VENUE_TAGS),
  "name",
  "cuisine",
  "sport",
  "access",
  "opening_hours",
  "website",
  "contact:website",
  "phone",
  "contact:phone",
  "addr:housenumber",
  "addr:street",
  "addr:city",
];

async function download(url: string): Promise<string> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const file = join(CACHE_DIR, url.split("/").pop()!);
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < REUSE_HOURS * 3_600_000) return file;
  console.log(`  Downloading ${url}`);
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok || !response.body) throw new Error(`Could not download the OpenStreetMap extract (${response.status}).`);
  const partial = `${file}.part`;
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(partial));
  const expected = Number(response.headers.get("content-length"));
  if (expected && statSync(partial).size !== expected) throw new Error("The OpenStreetMap extract download was cut short.");
  renameSync(partial, file);
  return file;
}

const sqlText = (text: string) => `'${text.replace(/'/g, "''")}'`;

async function readExtract(url: string): Promise<OsmVenueRow[]> {
  const file = (await download(url)).replace(/\\/g, "/");
  const db = await (await DuckDBInstance.create()).connect();
  await db.run("install spatial; load spatial;");
  const wanted = Object.entries(OSM_VENUE_TAGS)
    .map(([key, values]) => `tags[${sqlText(key)}] in (${Object.keys(values).map(sqlText).join(", ")})`)
    .join(" or ");
  const kept = `map_from_entries(list_filter(map_entries(tags), lambda e: e.key in (${KEPT_TAGS.map(sqlText).join(", ")})))`;

  console.log("  Reading venues from the OpenStreetMap extract");
  await db.run(
    `create temp table venues as
     select kind, id, lat, lon, refs, ${kept} as tags
     from ST_ReadOSM(${sqlText(file)})
     where kind in ('node', 'way') and tags['name'] is not null and (${wanted})`,
  );
  // A venue mapped as a building is a way: place it at the average of its
  // corners, which a second pass over the file looks up.
  await db.run(
    `create temp table corners as
     select distinct unnest(refs) as id from venues where kind = 'way'`,
  );
  await db.run(
    `create temp table corner_points as
     select o.id, o.lat, o.lon from ST_ReadOSM(${sqlText(file)}) o
     semi join corners c on o.id = c.id
     where o.kind = 'node'`,
  );
  const reader = await db.runAndReadAll(
    `select 'node/' || id as id, lat, lon as lng, tags from venues where kind = 'node'
     union all
     select 'way/' || w.id as id, avg(p.lat) as lat, avg(p.lon) as lng, any_value(w.tags) as tags
     from (select id, tags, unnest(refs) as ref from venues where kind = 'way') w
     join corner_points p on p.id = w.ref
     group by w.id`,
  );
  const rows = reader.getRowObjectsJson() as { id: string; lat: number; lng: number; tags: unknown }[];
  if (rows.length < 1000) throw new Error(`The OpenStreetMap extract looks wrong: only ${rows.length} venues.`);
  return rows.map((row) => ({
    id: row.id,
    lat: Number(row.lat),
    lng: Number(row.lng),
    tags: tagObject(row.tags),
  }));
}

/** DuckDB hands maps back as a list of {key, value}. */
function tagObject(raw: unknown): Record<string, string> {
  const tags: Record<string, string> = {};
  const entries = Array.isArray(raw) ? raw : ((raw as { entries?: unknown[] })?.entries ?? []);
  for (const entry of entries as { key: string; value: string }[]) {
    if (entry && typeof entry.key === "string" && typeof entry.value === "string") tags[entry.key] = entry.value;
  }
  return tags;
}

const extracts = new Map<string, Promise<OsmVenueRow[]>>();

/** One region's venues. The extract is read once per run, however many regions share it. */
export async function readOsmVenues(region: PlaceRegion): Promise<OsmVenueRow[]> {
  let all = extracts.get(region.osmExtract);
  if (!all) {
    all = readExtract(region.osmExtract);
    extracts.set(region.osmExtract, all);
  }
  return (await all).filter((row) => inBounds(region.bounds, row.lat, row.lng));
}
