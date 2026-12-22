// Turns raw Overture rows into Rally places, and works out what changed against
// a deployment. Pure functions only: no network, no files, no Convex.
import { createHash } from "node:crypto";
import { formatWeek } from "../../lib/openingHours.ts";
import {
  CLOSED_NAME,
  OSM_CLASSES,
  SKIPPED_SPORTS,
  SPORT_LABELS,
  UNNAMED_LABELS,
  UTILITY_PARK,
  categoryForOsmVenue,
  categoryForOverture,
  iconForOsm,
  iconForOsmVenue,
  iconForOverture,
} from "./categories.ts";

export const MIN_CONFIDENCE = 0.7;
/** Abort when a region or a sizeable category shifts by more than this. */
export const MAX_SHIFT = 0.15;
const SIZEABLE_CATEGORY = 100;
const DUPLICATE_METERS = 100;
/** Same-sport courts this close together are one place with several courts. */
const CLUSTER_METERS = 80;
const PARK_MERGE_METERS = 500;
/** How far an old cached row may sit from the imported place it becomes. */
const ADOPT_METERS = 200;
/** The same, for a name only one place has: big sites get pinned far apart. */
const ADOPT_UNIQUE_METERS = 500;
/** The same, for libraries, whose branch names differ between the sources. */
const ADOPT_LIBRARY_METERS = 100;
const CHAIN_RANK_PENALTY = 15;
const CHAIN_CATEGORIES = new Set(["cafe", "restaurant", "fast_food", "bakery", "ice_cream", "bar", "sports", "shop", "grocery"]);

export interface OvertureRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
  confidence: number;
  status: string | null;
  hierarchy: string[] | null;
  website: string | null;
  phone: string | null;
  socials: number;
  street: string | null;
  locality: string | null;
  sources: string[];
  license: string | null;
}

export interface OsmRow {
  record_id: string;
  class: string;
  name: string | null;
  sport: string | null;
  lat: number;
  lng: number;
  hectares: number;
  park: string | null;
}

/** One OpenStreetMap venue as osm.ts reads it: "node/123", a point, its tags. */
export interface OsmVenueRow {
  id: string;
  lat: number;
  lng: number;
  tags: Record<string, string>;
}

/** One BC liquor licence with its service hours (liquor.ts). */
export interface LiquorLicence {
  name: string;
  street: string;
  type: string;
  /** Monday first; null on a day without licensed service. 24-hour "HH:MM". */
  week: ({ open: string; close: string } | null)[];
}

export interface Place {
  source: "osm" | "overture";
  sourceId: string;
  name: string;
  category: string;
  /** A finer map icon than the category's, when the source says what it is. */
  icon?: string;
  lat: number;
  lng: number;
  address?: string;
  website?: string;
  phone?: string;
  /** OpenStreetMap `opening_hours` syntax, from OpenStreetMap only. */
  openingHours?: string;
  /** Licensed liquor service hours, same syntax, from the BC licence list. Not opening hours. */
  liquorHours?: string;
  license: string;
  rank: number;
  hash: string;
}

export interface ExistingPlace {
  _id: string;
  source: string;
  sourceId: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  region?: string;
  hash?: string;
  missingRelease?: string;
}

export type StagedChange =
  | { op: "upsert"; existingId?: string; place: Place }
  | { op: "missing" | "retire"; existingId: string };

interface Point {
  lat: number;
  lng: number;
}

function metersBetween(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6_371_000;
}

function normalizeName(name: string) {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

const placeKey = (place: { source: string; sourceId: string }) => `${place.source}:${place.sourceId}`;

export function countBy<T>(items: T[], key: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

/** A coarse grid, so "what is near this" never compares every pair. */
class Grid<T extends Point> {
  // ~500 m of latitude, and ~300 m of longitude at 52 degrees north. Looking
  // two cells each way therefore covers every search distance used here.
  private static readonly DEGREES = 0.0045;
  private cells = new Map<string, T[]>();

  add(item: T) {
    const key = `${Math.floor(item.lat / Grid.DEGREES)}:${Math.floor(item.lng / Grid.DEGREES)}`;
    const cell = this.cells.get(key);
    if (cell) cell.push(item);
    else this.cells.set(key, [item]);
  }

  near(point: Point, meters: number): T[] {
    const y = Math.floor(point.lat / Grid.DEGREES);
    const x = Math.floor(point.lng / Grid.DEGREES);
    const found: T[] = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (const item of this.cells.get(`${y + dy}:${x + dx}`) ?? []) {
          if (metersBetween(point, item) <= meters) found.push(item);
        }
      }
    }
    return found;
  }
}

/**
 * Ranks move in steps of five, so ties are common, and the database settles a
 * tie by age: the newest kind of place would crowd out the others. A fixed
 * fraction from the place's id settles it without favouring any kind.
 */
function tieBreak(sourceId: string): number {
  return (createHash("sha1").update(sourceId).digest().readUInt16BE(0) % 100) / 100;
}

function finish(place: Omit<Place, "hash">): Place {
  const rounded = {
    ...place,
    rank: Math.floor(place.rank) + tieBreak(place.sourceId),
    name: place.name.trim().replace(/\s+/g, " ").slice(0, 200),
    lat: Number(place.lat.toFixed(6)),
    lng: Number(place.lng.toFixed(6)),
  };
  const hash = createHash("sha1").update(JSON.stringify(rounded)).digest("hex").slice(0, 16);
  return { ...rounded, hash };
}

/** The same place with some fields changed, and its fingerprint redone. */
function refinish(place: Place, changes: Partial<Omit<Place, "hash">>): Place {
  const rest: Omit<Place, "hash"> & { hash?: string } = { ...place, ...changes };
  delete rest.hash;
  return finish(rest);
}

export function placesFromOverture(
  input: OvertureRow[],
  chainBranches: number,
): { places: Place[]; closedIds: Set<string> } {
  const closedIds = new Set<string>();
  const kept: { confidence: number; place: Omit<Place, "hash"> }[] = [];
  for (const row of input) {
    if (row.status === "permanently_closed" || CLOSED_NAME.test(row.name.trim())) {
      closedIds.add(row.id);
      continue;
    }
    const category = categoryForOverture(row.hierarchy ?? []);
    if (!category) continue;
    // Coarse steps on purpose: confidence wobbles every month, and a finer
    // score would rewrite most rows for no visible difference.
    const rank =
      40 +
      Math.round(((row.confidence - MIN_CONFIDENCE) / (1 - MIN_CONFIDENCE)) * 4) * 5 +
      Math.max(0, Math.min(row.sources.length - 1, 2)) * 8 +
      (row.website ? 5 : 0) +
      (row.socials > 0 ? 5 : 0);
    kept.push({
      confidence: row.confidence,
      place: {
        source: "overture",
        sourceId: row.id,
        name: row.name,
        category,
        icon: iconForOverture(row.hierarchy ?? []),
        lat: row.lat,
        lng: row.lng,
        address: [row.street, row.locality].filter(Boolean).join(", ") || undefined,
        website: row.website ?? undefined,
        phone: row.phone ?? undefined,
        license: row.license ?? "CDLA-Permissive-2.0",
        rank: Math.min(100, rank),
      },
    });
  }

  // The release still carries a few doubles. Keep the most trusted of each;
  // the id breaks ties so the same one wins every month.
  kept.sort((a, b) => b.confidence - a.confidence || a.place.sourceId.localeCompare(b.place.sourceId));
  const grid = new Grid<Point & { key: string }>();
  const unique: Omit<Place, "hash">[] = [];
  for (const { place } of kept) {
    const key = normalizeName(place.name);
    if (!key || grid.near(place, DUPLICATE_METERS).some((other) => other.key === key)) continue;
    grid.add({ lat: place.lat, lng: place.lng, key });
    unique.push(place);
  }

  // Chains have the best-documented records, so on data quality alone the map
  // would fill up with them before any local place.
  const branches = countBy(
    unique.filter((place) => CHAIN_CATEGORIES.has(place.category)),
    (place) => normalizeName(place.name),
  );
  // "Subway" makes "Subway Langara College" a Subway too.
  const isChain = ({ name, category }: { name: string; category: string }) => {
    if (!CHAIN_CATEGORIES.has(category)) return false;
    const words = name.trim().split(/\s+/);
    return words.some(
      (_, i) => (branches.get(normalizeName(words.slice(0, i + 1).join(" "))) ?? 0) >= chainBranches,
    );
  };
  const places = unique.map((place) =>
    finish(isChain(place) ? { ...place, rank: place.rank - CHAIN_RANK_PENALTY } : place),
  );
  return { places, closedIds };
}

/** "w123@4" (Overture's form, with a version) to "way/123" (ours). */
export function osmSourceId(recordId: string): string {
  const match = /^([nwr])(\d+)/.exec(recordId);
  if (!match) throw new Error(`Unexpected OSM record id: ${recordId}`);
  return `${{ n: "node", w: "way", r: "relation" }[match[1] as "n" | "w" | "r"]}/${match[2]}`;
}

function osmRank(row: OsmRow): number {
  switch (OSM_CLASSES[row.class]) {
    case "park":
      if (row.class === "garden") return 35;
      return row.hectares >= 5 ? 75 : row.hectares >= 1 ? 60 : 45;
    case "beach":
      return 60;
    case "landmark":
      return 30;
    case "viewpoint":
      return row.name ? 55 : 20;
    case "dog_park":
      return 45;
    case "playground":
      return 25;
    case "washroom":
      return 10;
    case "drinking_water":
      return 5;
    default:
      return row.name ? 50 : 35;
  }
}

export function placesFromOsm(input: OsmRow[]): Place[] {
  const places: Place[] = [];
  const seen = new Set<string>();
  const add = (row: OsmRow, name: string, at: Point) => {
    const sourceId = osmSourceId(row.record_id);
    if (seen.has(sourceId)) return;
    seen.add(sourceId);
    const category = OSM_CLASSES[row.class];
    places.push(
      finish({ source: "osm", sourceId, name, category, icon: iconForOsm(row.class, row.sport), lat: at.lat, lng: at.lng, license: "ODbL-1.0", rank: osmRank(row) }),
    );
  };
  const numericId = (row: OsmRow) => Number(/\d+/.exec(row.record_id)?.[0] ?? 0);
  const wanted = input.filter((row) => !(row.class === "park" && row.name && UTILITY_PARK.test(row.name.trim())));
  const byId = wanted.sort((a, b) => numericId(a) - numericId(b));

  // Named: one large park is often mapped as several shapes with one name, so
  // keep the biggest.
  const bySize = byId.filter((row) => row.name).sort((a, b) => b.hectares - a.hectares);
  const grid = new Grid<Point & { key: string }>();
  for (const row of bySize) {
    const name = normalizeName(row.name!);
    const key = `${OSM_CLASSES[row.class]}:${name}`;
    if (!name || grid.near(row, PARK_MERGE_METERS).some((other) => other.key === key)) continue;
    grid.add({ lat: row.lat, lng: row.lng, key });
    add(row, row.name!, row);
  }

  // Unnamed: group neighbouring courts of one sport, then name the group after
  // its park. The lowest OSM id stands for the group, so the group is stable.
  const kinds = new Map<string, { label: [string, string]; park: string | null; rows: OsmRow[] }>();
  for (const row of byId) {
    const classLabel = UNNAMED_LABELS[row.class];
    if (row.name || !classLabel) continue;
    const sport = row.class === "pitch" ? (row.sport ?? "").split(";")[0].trim() : "";
    if (SKIPPED_SPORTS.has(sport)) continue;
    const key = JSON.stringify([row.class, sport, row.park]);
    const kind = kinds.get(key) ?? { label: SPORT_LABELS[sport] ?? classLabel, park: row.park, rows: [] };
    kind.rows.push(row);
    kinds.set(key, kind);
  }
  for (const { label, park, rows } of kinds.values()) {
    const open = new Set(rows);
    for (const first of rows) {
      if (!open.delete(first)) continue;
      const cluster = [first];
      // `cluster` grows while it is walked, which is what chains a row of courts.
      for (const member of cluster) {
        for (const other of open) {
          if (metersBetween(member, other) > CLUSTER_METERS) continue;
          open.delete(other);
          cluster.push(other);
        }
      }
      const title = label[cluster.length > 1 ? 1 : 0];
      add(first, park ? `${title}, ${park}` : title, {
        lat: cluster.reduce((sum, row) => sum + row.lat, 0) / cluster.length,
        lng: cluster.reduce((sum, row) => sum + row.lng, 0) / cluster.length,
      });
    }
  }
  return places;
}

// ---------------------------------------------------------------- OSM venues

/** How far an OSM venue may sit from the Overture record of the same place. */
const VENUE_MATCH_METERS = 150;
/** A short name ("Glo") only matches a longer one this close. */
const SHORT_NAME_METERS = 50;

/** "Glo" and "Glo Restaurant & Lounge", "Caffè Fantastico" and "Caffe Fantastico". */
function sameName(a: string, b: string, meters: number): boolean {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const shorter = Math.min(x.length, y.length);
  return (x.includes(y) || y.includes(x)) && (shorter >= 5 || (shorter >= 3 && meters <= SHORT_NAME_METERS));
}

function osmVenueRank(tags: Record<string, string>): number {
  return (
    40 +
    (tags.website || tags["contact:website"] ? 5 : 0) +
    (tags.phone || tags["contact:phone"] ? 5 : 0) +
    (tags.opening_hours ? 5 : 0)
  );
}

/**
 * Adds the OpenStreetMap venues Overture lacks, and gives Overture places the
 * opening hours OpenStreetMap has for them. Overture still owns a place both
 * sources know. Returns the ids of the added venues.
 */
export function mergeOsmVenues(
  overture: Place[],
  venues: OsmVenueRow[],
): { places: Place[]; venueIds: Set<string>; hoursFilled: number } {
  const grid = new Grid<Point & { index: number }>();
  overture.forEach((place, index) => grid.add({ lat: place.lat, lng: place.lng, index }));
  const hours = new Map<number, string>();
  const added: Omit<Place, "hash">[] = [];
  const addedGrid = new Grid<Point & { key: string }>();

  // Lowest id first, so the same twin wins every month.
  const sorted = [...venues].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  for (const venue of sorted) {
    const { tags } = venue;
    const category = categoryForOsmVenue(tags);
    const name = tags.name?.trim();
    if (!category || !name || CLOSED_NAME.test(name)) continue;
    if (["private", "no", "customers"].includes(tags.access ?? "")) continue;

    const twin = grid
      .near(venue, VENUE_MATCH_METERS)
      .map((cell) => ({ index: cell.index, meters: metersBetween(venue, cell) }))
      .filter(({ index, meters }) => sameName(name, overture[index].name, meters))
      .sort((a, b) => a.meters - b.meters)[0];
    if (twin) {
      if (tags.opening_hours && !hours.has(twin.index)) hours.set(twin.index, tags.opening_hours);
      continue;
    }

    // A place mapped twice in OSM, as a point and as a building.
    const key = normalizeName(name);
    if (addedGrid.near(venue, DUPLICATE_METERS).some((other) => other.key === key)) continue;
    addedGrid.add({ lat: venue.lat, lng: venue.lng, key });
    const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
    const website = tags.website ?? tags["contact:website"];
    added.push({
      source: "osm",
      sourceId: venue.id,
      name,
      category,
      icon: iconForOsmVenue(tags),
      lat: venue.lat,
      lng: venue.lng,
      address: [street, tags["addr:city"]].filter(Boolean).join(", ") || undefined,
      website: website && /^https?:\/\//i.test(website) ? website : undefined,
      phone: tags.phone ?? tags["contact:phone"],
      openingHours: tags.opening_hours,
      license: "ODbL-1.0",
      rank: osmVenueRank(tags),
    });
  }

  const places = overture.map((place, index) => {
    const openingHours = hours.get(index);
    if (!openingHours || place.openingHours === openingHours) return place;
    return refinish(place, { openingHours });
  });
  return {
    places: [...places, ...added.map(finish)],
    venueIds: new Set(added.map((place) => place.sourceId)),
    hoursFilled: hours.size,
  };
}

// ---------------------------------------------------------------- liquor hours

const LIQUOR_CATEGORIES = new Set(["restaurant", "cafe", "fast_food", "bar", "nightlife", "cinema", "venue", "games", "sports", "culture"]);
/** Words that say what a place is, not which one it is. */
const GENERIC_WORDS = new Set(
  "the and restaurant restaurants cafe bar grill pub lounge bistro kitchen house inn hotel eatery cuisine company ltd inc co victoria vancouver".split(" "),
);
const DIRECTIONS: Record<string, string> = { east: "e", west: "w", north: "n", south: "s" };

/** "280 - 2950 DOUGLAS ST" and "2950 Douglas Street, Saanich" both give "2950 douglas". */
export function streetKey(address: string | undefined): string | null {
  if (!address) return null;
  const street = address
    .split(",")[0]
    .toLowerCase()
    .replace(/#\s*\w+|\b(unit|suite|ste)\s*\w+/g, " ")
    // "1-407 Alder Ave": the unit comes first, then the street number.
    .replace(/^\s*\w+\s*-\s*(\d+)/, "$1")
    .trim();
  const match = /^(\d+)[a-z]?\s+(.+)$/.exec(street);
  if (!match) return null;
  const words = match[2].split(/[^a-z0-9]+/).filter(Boolean).map((word) => DIRECTIONS[word] ?? word);
  const name = words.find((word) => !["e", "w", "n", "s"].includes(word)) ?? words[0];
  return name ? `${match[1]} ${name}` : null;
}

function nameWords(name: string): Set<string> {
  return new Set(
    name
      .normalize("NFKD")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3 && !GENERIC_WORDS.has(word)),
  );
}

/** Drops the licence number the list puts in names: "Floyd's Diner (041870)". */
export function licenceName(name: string): string {
  return name.replace(/\(\d+\)|\{[^}]*\}|^\d{5,}\s+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Gives places their licensed liquor service hours. The list has addresses but
 * no coordinates, so a licence goes to the place at the same street address
 * whose name shares a distinctive word with it.
 */
export function applyLiquorHours(places: Place[], licences: LiquorLicence[]): { places: Place[]; matched: number } {
  const byStreet = new Map<string, { index: number; words: Set<string> }[]>();
  places.forEach((place, index) => {
    if (!LIQUOR_CATEGORIES.has(place.category)) return;
    const key = streetKey(place.address);
    if (!key) return;
    const list = byStreet.get(key) ?? [];
    list.push({ index, words: nameWords(place.name) });
    byStreet.set(key, list);
  });

  const hours = new Map<number, string>();
  for (const licence of licences) {
    const key = streetKey(licence.street);
    const text = formatWeek(licence.week);
    if (!key || !text) continue;
    const name = licenceName(licence.name);
    const words = nameWords(name);
    const scored = (byStreet.get(key) ?? [])
      .map((candidate) => ({
        index: candidate.index,
        score:
          [...words].filter((word) => candidate.words.has(word)).length +
          (sameName(name, places[candidate.index].name, 0) ? 10 : 0),
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
    // Two places at one address that match equally well: too unsure to pick.
    const [best, next] = scored;
    if (best && (!next || best.score > next.score) && !hours.has(best.index)) hours.set(best.index, text);
  }

  const result = places.map((place, index) => {
    const liquorHours = hours.get(index);
    if (place.liquorHours === liquorHours) return place;
    return refinish(place, { liquorHours });
  });
  return { places: result, matched: hours.size };
}

/**
 * Pairs rows from the retired live fetch with the Overture place they really
 * are, so a row keeps its _id and every Notion pointing at it still works.
 * Returns Overture id -> old row id.
 */
function adoptOldRows(oldRows: ExistingPlace[], candidates: Place[]): Map<string, string> {
  const grid = new Grid<ExistingPlace>();
  for (const row of oldRows) grid.add(row);
  const sameName = countBy(candidates, (place) => normalizeName(place.name));
  const pairs: { sourceId: string; rowId: string; score: number }[] = [];
  for (const place of candidates) {
    const name = normalizeName(place.name);
    for (const row of grid.near(place, ADOPT_UNIQUE_METERS)) {
      const other = normalizeName(row.name);
      const meters = metersBetween(place, row);
      const exact = other === name && (meters <= ADOPT_METERS || sameName.get(name) === 1);
      const partial =
        meters <= ADOPT_METERS &&
        Math.min(name.length, other.length) >= 5 &&
        (name.includes(other) || other.includes(name));
      const library = meters <= ADOPT_LIBRARY_METERS && place.category === "library" && row.category === "library";
      // Exact names first, then partial ones, then libraries; nearest wins.
      if (!exact && !partial && !library) continue;
      pairs.push({
        sourceId: place.sourceId,
        rowId: row._id,
        score: meters + (exact ? 0 : partial ? 1_000 : 2_000),
      });
    }
  }
  pairs.sort((a, b) => a.score - b.score);
  const adopted = new Map<string, string>();
  const used = new Set<string>();
  for (const { sourceId, rowId } of pairs) {
    if (adopted.has(sourceId) || used.has(rowId)) continue;
    adopted.set(sourceId, rowId);
    used.add(rowId);
  }
  return adopted;
}

/** What OpenStreetMap supplies through Overture's base theme: parks, courts, washrooms... */
export const OSM_BASE_CATEGORIES = new Set(Object.values(OSM_CLASSES));

export function comparePlaces(
  existing: ExistingPlace[],
  incoming: Place[],
  closedIds: Set<string>,
  release: string,
): { changes: StagedChange[]; unchanged: number; adopted: number } {
  const existingByKey = new Map(existing.map((row) => [placeKey(row), row]));
  const incomingKeys = new Set(incoming.map(placeKey));
  // Also OpenStreetMap venues Overture has since picked up, or the place would
  // show twice until the old row's month of grace is over.
  const replaceable = (row: ExistingPlace) =>
    !row.region || (row.source === "osm" && !OSM_BASE_CATEGORIES.has(row.category));
  const adopted = adoptOldRows(
    existing.filter((row) => replaceable(row) && !incomingKeys.has(placeKey(row))),
    incoming.filter((place) => place.source === "overture" && !existingByKey.has(placeKey(place))),
  );
  const adoptedIds = new Set(adopted.values());

  const changes: StagedChange[] = [];
  let unchanged = 0;
  for (const place of incoming) {
    const current = existingByKey.get(placeKey(place));
    if (current && current.hash === place.hash && !current.missingRelease) unchanged++;
    else changes.push({ op: "upsert", existingId: current?._id ?? adopted.get(place.sourceId), place });
  }
  for (const row of existing) {
    if (incomingKeys.has(placeKey(row)) || adoptedIds.has(row._id)) continue;
    // Gone from the source is not the same as closed, so an imported place gets
    // one release of grace. Old cache rows were never ours: retire them now.
    const secondMiss = row.missingRelease !== undefined && row.missingRelease !== release;
    if (!row.region || closedIds.has(row.sourceId) || secondMiss) changes.push({ op: "retire", existingId: row._id });
    else if (!row.missingRelease) changes.push({ op: "missing", existingId: row._id });
  }
  return { changes, unchanged, adopted: adopted.size };
}

/** Problems that suggest the source changed shape rather than the city did. */
export function suspiciousShifts(existing: ExistingPlace[], incoming: Place[]): string[] {
  if (incoming.length === 0) return ["The release produced no places."];
  // What the last release held: places already missing then do not count.
  const before = existing.filter((row) => row.region && !row.missingRelease);
  if (before.length === 0) return [];
  const problems: string[] = [];
  const check = (label: string, was: number, now: number) => {
    const shift = (now - was) / was;
    if (Math.abs(shift) > MAX_SHIFT) problems.push(`${label}: ${was} -> ${now} (${(shift * 100).toFixed(0)}%)`);
  };
  check("all places", before.length, incoming.length);
  const now = countBy(incoming, (place) => place.category);
  for (const [category, was] of countBy(before, (row) => row.category)) {
    if (was >= SIZEABLE_CATEGORY) check(category, was, now.get(category) ?? 0);
  }
  return problems;
}
