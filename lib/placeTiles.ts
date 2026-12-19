// Web-Mercator tile keys for the `places` table. A place stores the tile it
// falls in at two zooms, so a map view reads a handful of index ranges instead
// of scanning a latitude band (DOCUMENTATION/places-data.md section 4).
//   tile12 — about 6.5 km across in BC: city-wide views, best-ranked places only.
//   tile15 — about 800 m across: street-level views and "near me" lookups.
// No imports, so Convex, the browser and the Node import script all share it.

export type TileLevel = 12 | 15;

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface TileRange {
  level: TileLevel;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Widest view we load places for; beyond it a place layer is just noise. */
export const MAX_TILES_PER_VIEW = 80;
/** Switch to the coarse level once a view needs more fine tiles than this. */
const MAX_FINE_TILES = 36;
const MAX_MERCATOR_LAT = 85.0511;

export function tileXY(lat: number, lng: number, level: TileLevel) {
  const n = 2 ** level;
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  const clamp = (value: number) => Math.max(0, Math.min(n - 1, Math.floor(value)));
  return {
    x: clamp(((lng + 180) / 360) * n),
    y: clamp(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n),
  };
}

export function tileKey(x: number, y: number): string {
  return `${x}/${y}`;
}

export function tileKeyAt(lat: number, lng: number, level: TileLevel): string {
  const { x, y } = tileXY(lat, lng, level);
  return tileKey(x, y);
}

/** Height (and, near enough, width) of one tile on the ground. */
export function tileSizeMeters(lat: number, level: TileLevel): number {
  return (40_075_017 * Math.cos((lat * Math.PI) / 180)) / 2 ** level;
}

export function tileRange(bounds: Bounds, level: TileLevel): TileRange {
  const nw = tileXY(bounds.north, bounds.west, level);
  const se = tileXY(bounds.south, bounds.east, level);
  return { level, minX: nw.x, maxX: se.x, minY: nw.y, maxY: se.y };
}

export function tileCount(range: TileRange): number {
  return Math.max(0, range.maxX - range.minX + 1) * Math.max(0, range.maxY - range.minY + 1);
}

export function tileKeysInRange(range: TileRange): string[] {
  const keys: string[] = [];
  for (let x = range.minX; x <= range.maxX; x++) {
    for (let y = range.minY; y <= range.maxY; y++) keys.push(tileKey(x, y));
  }
  return keys;
}

/**
 * The tiles a map view needs, or null when it is too wide to be useful. Whole
 * tiles, so small pans ask the same question and reuse the same query.
 */
export function tileRangeForView(bounds: Bounds): TileRange | null {
  const fine = tileRange(bounds, 15);
  if (tileCount(fine) <= MAX_FINE_TILES) return fine;
  const coarse = tileRange(bounds, 12);
  return tileCount(coarse) <= MAX_TILES_PER_VIEW ? coarse : null;
}
