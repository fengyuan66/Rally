import type { MoodId } from "./moods";

// Place categories, plus the settings for the older live OpenStreetMap fetch.
// Regions in lib/placeRegions.ts come from a monthly bulk import instead
// (DOCUMENTATION/places-data.md); everywhere else still asks the public
// Overpass API until it is imported, at which point the Overpass half of this
// file goes away.

export interface OsmTagFilter {
  key: string;
  value: string;
}

export interface PlaceCategory {
  id: string;
  label: string;
  emoji: string;
  // Which mood chips this category is a sensible answer for. "surprise"
  // is deliberately absent everywhere — it means "all categories".
  moods: MoodId[];
  // OSM tags that identify this category. Any one match is enough. Empty for
  // categories only the bulk import fills (scripts/places/categories.ts).
  tags: OsmTagFilter[];
  // A convenience, not a destination: on the map, but never suggested as
  // somewhere to meet.
  amenity?: boolean;
}

export const PLACE_CATEGORIES: PlaceCategory[] = [
  { id: "cafe", label: "cafe", emoji: "☕", moods: ["food", "productive"], tags: [{ key: "amenity", value: "cafe" }] },
  { id: "restaurant", label: "restaurant", emoji: "🍽️", moods: ["food"], tags: [{ key: "amenity", value: "restaurant" }] },
  { id: "fast_food", label: "quick bite", emoji: "🍟", moods: ["food"], tags: [{ key: "amenity", value: "fast_food" }] },
  { id: "bakery", label: "bakery", emoji: "🥐", moods: ["food"], tags: [{ key: "shop", value: "bakery" }] },
  { id: "ice_cream", label: "ice cream", emoji: "🍦", moods: ["food"], tags: [{ key: "amenity", value: "ice_cream" }] },
  {
    id: "bar",
    label: "bar",
    emoji: "🍻",
    moods: ["food", "chaotic"],
    tags: [
      { key: "amenity", value: "bar" },
      { key: "amenity", value: "pub" },
    ],
  },
  {
    id: "market",
    label: "market",
    emoji: "🧺",
    moods: ["food", "chaotic"],
    tags: [{ key: "amenity", value: "marketplace" }],
  },
  {
    id: "park",
    label: "park",
    emoji: "🌳",
    moods: ["active", "productive"],
    tags: [
      { key: "leisure", value: "park" },
      { key: "leisure", value: "garden" },
    ],
  },
  {
    id: "sports",
    label: "sports spot",
    emoji: "🏀",
    moods: ["active"],
    tags: [
      { key: "leisure", value: "pitch" },
      { key: "leisure", value: "sports_centre" },
      { key: "leisure", value: "fitness_centre" },
      { key: "leisure", value: "swimming_pool" },
      { key: "leisure", value: "track" },
    ],
  },
  {
    id: "viewpoint",
    label: "viewpoint",
    emoji: "🌅",
    moods: ["active"],
    tags: [{ key: "tourism", value: "viewpoint" }],
  },
  {
    id: "games",
    label: "games",
    emoji: "🎳",
    moods: ["chaotic", "active"],
    tags: [
      { key: "leisure", value: "bowling_alley" },
      { key: "leisure", value: "amusement_arcade" },
      { key: "leisure", value: "escape_game" },
    ],
  },
  {
    id: "nightlife",
    label: "nightlife",
    emoji: "🎧",
    moods: ["chaotic"],
    tags: [
      { key: "amenity", value: "nightclub" },
      { key: "amenity", value: "karaoke_box" },
    ],
  },
  {
    id: "cinema",
    label: "cinema",
    emoji: "🎬",
    moods: ["chaotic"],
    tags: [
      { key: "amenity", value: "cinema" },
      { key: "amenity", value: "theatre" },
    ],
  },
  {
    id: "library",
    label: "library",
    emoji: "📚",
    moods: ["productive"],
    tags: [{ key: "amenity", value: "library" }],
  },
  {
    id: "study",
    label: "study spot",
    emoji: "🧑‍💻",
    moods: ["productive"],
    tags: [
      { key: "amenity", value: "coworking_space" },
      { key: "amenity", value: "university" },
      { key: "amenity", value: "college" },
    ],
  },
  {
    id: "culture",
    label: "culture",
    emoji: "🖼️",
    moods: ["productive", "chaotic"],
    tags: [
      { key: "tourism", value: "museum" },
      { key: "tourism", value: "gallery" },
      { key: "amenity", value: "arts_centre" },
    ],
  },
  { id: "landmark", label: "landmark", emoji: "🏛️", moods: [], tags: [] },
  { id: "beach", label: "beach", emoji: "🏖️", moods: ["active"], tags: [] },
  { id: "dog_park", label: "dog park", emoji: "🐕", moods: ["active"], tags: [] },
  { id: "playground", label: "playground", emoji: "🛝", moods: [], tags: [] },
  { id: "shop", label: "fun shop", emoji: "🛍️", moods: ["chaotic"], tags: [] },
  { id: "venue", label: "event venue", emoji: "🎤", moods: ["chaotic"], tags: [] },
  { id: "community", label: "community centre", emoji: "🏘️", moods: ["active", "productive"], tags: [] },
  { id: "washroom", label: "washroom", emoji: "🚻", moods: [], tags: [], amenity: true },
  { id: "drinking_water", label: "drinking water", emoji: "🚰", moods: [], tags: [], amenity: true },
];

// Dot colors for the map's place layer, grouped by feel: warm for food,
// green for outdoors, violet for nightlife/games, blue for heads-down.
// Kept next to the categories so a new category can't ship without one.
export const PLACE_CATEGORY_COLORS: Record<string, string> = {
  cafe: "#b45309",
  restaurant: "#ea580c",
  fast_food: "#f59e0b",
  bakery: "#d97706",
  ice_cream: "#fb7185",
  bar: "#db2777",
  market: "#ca8a04",
  park: "#16a34a",
  sports: "#0d9488",
  viewpoint: "#059669",
  games: "#7c3aed",
  nightlife: "#a21caf",
  cinema: "#6366f1",
  library: "#2563eb",
  study: "#0ea5e9",
  culture: "#4f46e5",
  landmark: "#92400e",
  beach: "#eab308",
  dog_park: "#65a30d",
  playground: "#14b8a6",
  shop: "#e11d48",
  venue: "#9333ea",
  community: "#0284c7",
  washroom: "#64748b",
  drinking_water: "#38bdf8",
};

export const PLACE_FALLBACK_COLOR = "#6b7280";

export function placeColor(categoryId: string): string {
  return PLACE_CATEGORY_COLORS[categoryId] ?? PLACE_FALLBACK_COLOR;
}

export const PLACE_CATEGORY_IDS = PLACE_CATEGORIES.map((c) => c.id);

export function categoryById(id: string): PlaceCategory | undefined {
  return PLACE_CATEGORIES.find((c) => c.id === id);
}

// "surprise" and any unrecognised mood mean "anywhere you could meet".
export function categoriesForMood(mood: string): PlaceCategory[] {
  const matched = PLACE_CATEGORIES.filter((c) => (c.moods as string[]).includes(mood));
  return matched.length > 0 ? matched : PLACE_CATEGORIES.filter((c) => !c.amenity);
}

export function categoryForTags(tags: Record<string, string>): PlaceCategory | undefined {
  return PLACE_CATEGORIES.find((c) => c.tags.some((t) => tags[t.key] === t.value));
}

// A one-line street address, best effort — OSM addr:* tags are optional and
// often partial, so every piece is treated as missing-by-default.
export function addressFromTags(tags: Record<string, string>): string | undefined {
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const parts = [street, tags["addr:city"]].filter((p) => p && p.length > 0);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

// Overpass is served by a handful of volunteer-run mirrors, any of which
// can be busy, rate-limiting, or unreachable from a given network. Try them
// in order. Override with the OVERPASS_URL Convex env var to pin one (or a
// self-hosted instance).
// Ordered by what actually answered from a Convex action: the main
// overpass-api.de host refuses connections from Convex's egress, and the
// kumi/private.coffee mirrors were returning 5xx, so the French mirror
// leads.
export const OVERPASS_ENDPOINTS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

// Overpass is a shared free service — keep queries small and cache hard.
export const MAX_OVERPASS_RADIUS_METERS = 8_000;
// Fetching a whole city from the shared Overpass service is unreliable. We
// instead cache overlapping 8 km tiles around the user, then allow the map to
// read a much wider radius from that local Convex cache.
export const PLACE_TILE_RADIUS_METERS = MAX_OVERPASS_RADIUS_METERS;
export const PLACE_TILE_SIZE_DEGREES = 0.1;
export const PLACE_PREFETCH_GRID_RADIUS = 1;
export const DEFAULT_PLACE_DISPLAY_RADIUS_METERS = 25_000;
export const MAX_PLACE_DISPLAY_RADIUS_METERS = 25_000;
// Searching by name may reach across a whole metro area.
export const MAX_PLACE_SEARCH_RADIUS_METERS = 60_000;
export const MAX_OVERPASS_RESULTS = 400;
export const OVERPASS_TIMEOUT_SECONDS = 60;
export const PLACE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// A fetch that came back empty is usually a busy endpoint or a bad query,
// not a genuinely place-free area, so it expires quickly.
export const PLACE_EMPTY_CACHE_TTL_MS = 60 * 60 * 1000;

export function buildOverpassQuery(args: {
  lat: number;
  lng: number;
  radiusMeters: number;
  categories: PlaceCategory[];
}): string {
  const radius = Math.round(Math.min(args.radiusMeters, MAX_OVERPASS_RADIUS_METERS));
  const lat = args.lat.toFixed(5);
  const lng = args.lng.toFixed(5);

  // One clause per tag key with the values regex-joined, not one clause per
  // tag: ~30 separate `around` statements time out past a ~2 km radius,
  // while four of them answer a full 8 km query in seconds.
  const byKey = new Map<string, Set<string>>();
  for (const tag of args.categories.flatMap((c) => c.tags)) {
    const values = byKey.get(tag.key) ?? new Set<string>();
    values.add(tag.value);
    byKey.set(tag.key, values);
  }

  // `nwr` covers nodes, ways and relations; `["name"]` drops the unnamed
  // geometry that would be useless in a plan ("meet at the unnamed pitch").
  const clauses = [...byKey.entries()]
    .map(
      ([key, values]) =>
        `  nwr(around:${radius},${lat},${lng})["${key}"~"^(${[...values].join("|")})$"]["name"];`,
    )
    .join("\n");

  return `[out:json][timeout:${OVERPASS_TIMEOUT_SECONDS}];\n(\n${clauses}\n);\nout center ${MAX_OVERPASS_RESULTS};`;
}

// Cache key for a fixed, ~11 km tile. Fixed tiles mean revisiting an area
// shares one cache record between sessions and users rather than creating a
// new request for every slightly different GPS coordinate.
export function placeFetchCellKey(lat: number, lng: number, radiusMeters: number): string {
  const latTile = Math.floor(lat / PLACE_TILE_SIZE_DEGREES);
  const lngTile = Math.floor(lng / PLACE_TILE_SIZE_DEGREES);
  const bucket = Math.ceil(Math.min(radiusMeters, MAX_OVERPASS_RADIUS_METERS) / 1_000);
  return `${latTile}:${lngTile}:${bucket}`;
}

/**
 * The current tile followed by its eight neighbours. The list is ordered so
 * the visible area is cached first and the outer area fills in gradually.
 */
export function placePrefetchTileCenters(lat: number, lng: number) {
  const baseLatTile = Math.floor(lat / PLACE_TILE_SIZE_DEGREES);
  const baseLngTile = Math.floor(lng / PLACE_TILE_SIZE_DEGREES);
  const tiles: { lat: number; lng: number }[] = [];

  for (let distance = 0; distance <= PLACE_PREFETCH_GRID_RADIUS; distance++) {
    for (let latOffset = -distance; latOffset <= distance; latOffset++) {
      for (let lngOffset = -distance; lngOffset <= distance; lngOffset++) {
        if (Math.max(Math.abs(latOffset), Math.abs(lngOffset)) !== distance) continue;
        tiles.push({
          lat: (baseLatTile + latOffset + 0.5) * PLACE_TILE_SIZE_DEGREES,
          lng: (baseLngTile + lngOffset + 0.5) * PLACE_TILE_SIZE_DEGREES,
        });
      }
    }
  }

  return tiles;
}
