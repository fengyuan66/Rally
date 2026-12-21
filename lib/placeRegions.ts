import type { Bounds } from "./placeTiles";

// Areas covered by the bulk places import. Opening a new city starts with an
// entry here (DOCUMENTATION/places-data.md section 6). Listing a region does
// not make it live: convex/places.ts only treats it as covered once an import
// has finished and written its `placeRegions` row. Outside these, the map has no
// new places.
export interface PlaceRegion {
  id: string;
  label: string;
  /** ISO country code. Drops places across a border inside the box. */
  country: string;
  bounds: Bounds;
  /**
   * A food, drink or fitness name with this many branches here is a chain, and
   * ranks below one-off places. Bigger cities need a higher number, or their
   * small local chains get treated like Subway.
   */
  chainBranches: number;
  /** IANA zone, for reading opening hours on local time. */
  timeZone: string;
  /** The Geofabrik OpenStreetMap extract that covers the region, for its venues. */
  osmExtract: string;
}

const BC_EXTRACT = "https://download.geofabrik.de/north-america/canada/british-columbia-latest.osm.pbf";

export const PLACE_REGIONS: PlaceRegion[] = [
  {
    id: "victoria",
    label: "Greater Victoria",
    country: "CA",
    bounds: { south: 48.3, west: -123.65, north: 48.72, east: -123.2 },
    chainBranches: 4,
    timeZone: "America/Vancouver",
    osmExtract: BC_EXTRACT,
  },
  {
    id: "metro-vancouver",
    label: "Metro Vancouver",
    country: "CA",
    // Starts at the US border and runs from Bowen Island to Langley.
    bounds: { south: 49.0, west: -123.35, north: 49.45, east: -122.4 },
    chainBranches: 10,
    timeZone: "America/Vancouver",
    osmExtract: BC_EXTRACT,
  },
];

export function inBounds(bounds: Bounds, lat: number, lng: number): boolean {
  return lat >= bounds.south && lat < bounds.north && lng >= bounds.west && lng < bounds.east;
}

export function placeRegionAt(lat: number, lng: number): PlaceRegion | undefined {
  return PLACE_REGIONS.find((region) => inBounds(region.bounds, lat, lng));
}
