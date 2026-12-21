// The map look for the localmap-rendersaver experiment
// (DOCUMENTATION/brainstorming_feature_lists.md). It colours Protomaps' open
// map layers; the map data itself comes from a file made by
// scripts/localmap/extract.ts, so a newer data file needs no change here.
//
// Direction (2026-12-20): look as much like MapTiler Streets, Rally's current
// map, as possible. The colours below were matched by eye from screenshots.
// Nothing is copied from MapTiler's style file: its terms forbid reusing it
// outside their service.
import { LIGHT, layers, type Flavor } from "@protomaps/basemaps";
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

const land = "#f4f0e8";
const landDeep = "#ece7dd";
const park = "#d3e6bb";
const wood = "#c5dea7";
const water = "#8accf7";
const minorCasing = "#d9d3ca";
const mainFill = "#fde596";
const mainCasing = "#e3c36f";
const highwayFill = "#fcd462";
const highwayCasing = "#d9ad45";
const ink = "#333333";
const inkSoft = "#666666";

export const STREETS_LIKE_FLAVOR: Flavor = {
  ...LIGHT,
  background: land,
  earth: land,
  park_a: park,
  park_b: park,
  wood_a: wood,
  wood_b: wood,
  scrub_a: park,
  scrub_b: wood,
  zoo: park,
  hospital: "#f5e4e2",
  industrial: landDeep,
  school: "#f0e8dc",
  pedestrian: "#f7f4ef",
  sand: "#f5ecc9",
  beach: "#f7ecc4",
  glacier: "#ffffff",
  aerodrome: "#e8e4dc",
  runway: "#d8d3ca",
  military: landDeep,
  pier: "#e6e1d8",
  water,
  buildings: "#e0dad1",

  // Side streets are white with grey edges; main roads and highways are
  // yellow with darker edges, as on MapTiler.
  other: "#ffffff",
  minor_service: "#ffffff",
  minor_a: "#ffffff",
  minor_b: "#ffffff",
  link: mainFill,
  major: mainFill,
  highway: highwayFill,
  minor_service_casing: minorCasing,
  minor_casing: minorCasing,
  link_casing: mainCasing,
  major_casing_early: mainCasing,
  major_casing_late: mainCasing,
  highway_casing_early: highwayCasing,
  highway_casing_late: highwayCasing,
  bridges_other: "#ffffff",
  bridges_minor: "#ffffff",
  bridges_link: mainFill,
  bridges_major: mainFill,
  bridges_highway: highwayFill,
  bridges_other_casing: minorCasing,
  bridges_minor_casing: minorCasing,
  bridges_link_casing: mainCasing,
  bridges_major_casing: mainCasing,
  bridges_highway_casing: highwayCasing,
  tunnel_other: "#f2efe9",
  tunnel_minor: "#f2efe9",
  tunnel_link: "#fbefc8",
  tunnel_major: "#fbefc8",
  tunnel_highway: "#fae3a3",
  tunnel_other_casing: minorCasing,
  tunnel_minor_casing: minorCasing,
  tunnel_link_casing: mainCasing,
  tunnel_major_casing: mainCasing,
  tunnel_highway_casing: highwayCasing,
  railway: "#bdb7ae",
  boundaries: "#9e9cab",

  roads_label_minor: inkSoft,
  roads_label_minor_halo: "#ffffff",
  roads_label_major: "#555555",
  roads_label_major_halo: "#ffffff",
  ocean_label: "#3f7fb5",
  subplace_label: inkSoft,
  subplace_label_halo: "#ffffff",
  city_label: ink,
  city_label_halo: "#ffffff",
  state_label: "#8a8a8a",
  state_label_halo: "#ffffff",
  country_label: "#6f6f6f",
  address_label: "#8c8c8c",
  address_label_halo: "#ffffff",

  landcover: {
    grassland: "#dcebc8",
    barren: "#f1ead9",
    urban_area: "#efebe3",
    farmland: "#e6efd2",
    glacier: "#ffffff",
    scrub: "#d6e7c0",
    forest: wood,
  },
};

// Fonts and icons for the open style. Fine for an experiment; a real launch
// would host these next to the map files.
const ASSETS = "https://protomaps.github.io/basemaps-assets";

/**
 * A complete MapLibre style that draws `pmtilesUrl` in the Streets-like look.
 * `mapPlaces` keeps the map's own place icons (OpenStreetMap's shops, cafes,
 * parks...). They are not Rally places, so tapping one does nothing.
 */
export function rallyStyle(pmtilesUrl: string, { mapPlaces = false } = {}): StyleSpecification {
  return {
    version: 8,
    glyphs: `${ASSETS}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${ASSETS}/sprites/v4/light`,
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${pmtilesUrl}`,
        attribution:
          '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>',
      },
    },
    layers: layers("protomaps", STREETS_LIKE_FLAVOR, { lang: "en" })
      .filter((layer) => mapPlaces || layer.id !== "pois")
      .map(yellowOnlyPrimary),
  };
}

// Protomaps calls primary, secondary and tertiary roads all "major", so the
// flavor alone would turn every mid-sized street yellow. MapTiler keeps
// secondary and tertiary streets (Fort, Yates, Government) white, so colour
// by the road's real class instead.
const PRIMARY = ["primary", "primary_link", "trunk", "trunk_link"];
function byRoadClass(primary: string, other: string): ExpressionSpecification {
  return ["match", ["get", "kind_detail"], PRIMARY, primary, other];
}
function yellowOnlyPrimary(layer: LayerSpecification): LayerSpecification {
  if (layer.type !== "line" || !/major/.test(layer.id)) return layer;
  const casing = layer.id.includes("casing");
  const color = layer.id.includes("tunnels")
    ? byRoadClass(casing ? mainCasing : "#fbefc8", casing ? minorCasing : "#f2efe9")
    : byRoadClass(casing ? mainCasing : mainFill, casing ? minorCasing : "#ffffff");
  return { ...layer, paint: { ...layer.paint, "line-color": color } };
}
