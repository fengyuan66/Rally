// Reads one region out of an Overture Maps release on S3, with DuckDB, and hands
// back Rally places. Nothing here knows about Convex.
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { inBounds, type PlaceRegion } from "../../lib/placeRegions.ts";
import { IGNORED_NAMES, OSM_CLASSES, OVERTURE_ROOTS } from "./categories.ts";
import { readLiquorLicences } from "./liquor.ts";
import { readOsmVenues } from "./osm.ts";
import {
  MIN_CONFIDENCE,
  applyLiquorHours,
  mergeOsmVenues,
  placesFromOsm,
  placesFromOverture,
  type OsmRow,
  type OvertureRow,
  type Place,
} from "./transform.ts";

const STAC_CATALOG = "https://stac.overturemaps.org/catalog.json";

export async function latestRelease(): Promise<string> {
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

export interface Extract {
  places: Place[];
  /** Overture ids the release itself marks permanently closed. */
  closedIds: Set<string>;
  /** OpenStreetMap venues added because Overture lacks them. Empty for a snapshot. */
  venueIds: Set<string>;
}

export async function extractRegion(region: PlaceRegion, release: string): Promise<Extract> {
  const db = await (await DuckDBInstance.create()).connect();
  await db.run("install httpfs; load httpfs; install spatial; load spatial; set s3_region = 'us-west-2';");
  const overture = placesFromOverture(await readOverture(db, region, release), region.chainBranches);
  const osm = placesFromOsm(await readOsm(db, region, release));

  console.log("Reading OpenStreetMap venues and BC liquor licences");
  const venues = mergeOsmVenues(overture.places, await readOsmVenues(region));
  const liquor = applyLiquorHours(venues.places, await readLiquorLicences());
  console.log(
    `  ${venues.venueIds.size} venues Overture lacks added, ${venues.hoursFilled} Overture places given ` +
      `opening hours, ${liquor.matched} given liquor service hours`,
  );

  const places = [...liquor.places, ...osm].filter((place) => inBounds(region.bounds, place.lat, place.lng));
  return { places, closedIds: overture.closedIds, venueIds: venues.venueIds };
}
