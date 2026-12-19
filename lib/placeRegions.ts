import type { Bounds } from "./placeTiles";

// Areas covered by the bulk places import. Opening a new city starts with an
// entry here (DOCUMENTATION/places-data.md section 6). Listing a region does
// not make it live: convex/places.ts only treats it as covered once an import
// has finished and written its `placeRegions` row.
export interface PlaceRegion {
  id: string;
  label: string;
  /** ISO country code. Drops places across a border inside the box. */
  country: string;
  bounds: Bounds;
}

export const PLACE_REGIONS: PlaceRegion[] = [
  {
    id: "victoria",
    label: "Greater Victoria",
    country: "CA",
    bounds: { south: 48.3, west: -123.65, north: 48.72, east: -123.2 },
  },
];

export function inBounds(bounds: Bounds, lat: number, lng: number): boolean {
  return lat >= bounds.south && lat < bounds.north && lng >= bounds.west && lng < bounds.east;
}

export function placeRegionAt(lat: number, lng: number): PlaceRegion | undefined {
  return PLACE_REGIONS.find((region) => inBounds(region.bounds, lat, lng));
}
