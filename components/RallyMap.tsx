"use client";

import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PLACE_CATEGORY_COLORS, PLACE_FALLBACK_COLOR, categoryById } from "@/lib/places";
import type { Bounds } from "@/lib/placeTiles";
import { addPlaceIcons, hideBasemapPlaceIcons, loadPlaceIcons, placeIconImage } from "@/lib/placeIcons";
import { openStateAt } from "@/lib/openingHours";
import { placeRegionAt } from "@/lib/placeRegions";

// The neutral view for someone whose location we don't have. This is
// deliberately not a city-specific fallback: an approximate map view must
// never be presented as the user's location.
export const INITIAL_MAP_CENTER = { lat: 20, lng: 0 };
const USER_ZOOM = 15;
// How long to hold the first map download for a location. Long enough for a
// normal fix, short enough that an unanswered permission prompt still gets a map.
const LOCATION_WAIT_MS = 3_000;

export interface StatusPin {
  id: string;
  lat: number;
  lng: number;
  mood: string;
  name: string;
}

export interface NotionPin {
  id: string;
  lat: number;
  lng: number;
  title: string;
  type: "public" | "private" | "business";
}

// A real-world place (convex/places.ts).
export interface PlacePin {
  id: string;
  lat: number;
  lng: number;
  name: string;
  category: string;
  /** A finer icon than the category's (pizza, tennis), when the source knew. */
  icon?: string;
  address?: string;
  /** OpenStreetMap opening_hours syntax (lib/openingHours.ts). */
  openingHours?: string;
  /** Licensed liquor service hours, same syntax. Not opening hours. */
  liquorHours?: string;
  website?: string;
  phone?: string;
  /** Which data set the place came from; decides the credit line. */
  source: "osm" | "overture";
  /** Higher-ranked places win when labels would overlap. */
  rank: number;
  /** Omitted until the viewer's own location is known. */
  distanceMeters?: number;
}

export interface MeetingPlacePick {
  lat: number;
  lng: number;
  name: string;
}

// A collaborative map pin (collabmap.md CM1) — start/end/waypoint for a
// future route (CM2/CM3), or a free-standing custom marker.
export interface MapPin {
  id: string;
  kind: "start" | "end" | "waypoint" | "custom";
  lat: number;
  lng: number;
  label?: string;
}

export interface MapPinPick {
  lat: number;
  lng: number;
}

export interface WalkingRoute {
  coordinates: number[][];
  distanceMeters: number;
  durationSeconds: number;
}

// Co-create map route drawing (CM2/CM3, DOCUMENTATION/collabmap.md). A
// "freedraw" path is raw pointer input, never snapped to roads. A "drawn"
// path is a click-placed vertex list that was road-snapped (convex
// mapFeatures.snapRoute) before being saved. An "auto" path is ORS walking
// directions generated end-to-end between two points.
export type RouteMode = "freedraw" | "drawn" | "auto";

// The active drawing tool. Distinct from RouteMode: the click-to-draw TOOL
// is called "draw" in the UI, but once its vertices are snapped and saved
// they become a route in "drawn" MODE — the tool name and the saved mode
// intentionally read differently so the two are never confused in code.
export type DrawTool = "none" | "freedraw" | "draw" | "auto";

export interface MapRoute {
  id: string;
  mode: RouteMode;
  coordinates: { lat: number; lng: number }[];
  distanceMeters?: number;
  durationSeconds?: number;
  label?: string;
  color?: string;
}

/** A freshly finalized freedraw or auto-route path, not yet saved. */
export interface RouteDraft {
  mode: "freedraw" | "auto";
  coordinates: { lat: number; lng: number }[];
}

/** One located step of the trip planner, in itinerary order (collabmap.md CM4). */
export interface TripStop {
  id: string;
  lat: number;
  lng: number;
  name: string;
}

/** A spot someone asked to see, from "View on map" in the Trip or Vote tab. */
export interface MapFocus {
  lat: number;
  lng: number;
  name: string;
}

const NOTION_COLOR: Record<NotionPin["type"], string> = {
  public: "#16a34a",
  private: "#7c3aed",
  business: "#ea580c",
};

const MAP_PIN_COLOR: Record<MapPin["kind"], string> = {
  start: "#16a34a",
  end: "#dc2626",
  waypoint: "#2563eb",
  custom: "#6b7280",
};

const STATUSES_SOURCE_ID = "statuses";
const CLUSTERS_LAYER_ID = "status-clusters";
const CLUSTER_COUNT_LAYER_ID = "status-cluster-count";
const UNCLUSTERED_LAYER_ID = "status-unclustered-point";
const RADIUS_SOURCE_ID = "radius-circle";
const RADIUS_FILL_LAYER_ID = "radius-circle-fill";
const RADIUS_OUTLINE_LAYER_ID = "radius-circle-outline";
// MapLibre types `match` as a fixed-shape tuple, which a spread of the
// category/color pairs can't satisfy — build it once and assert the shape.
const PLACE_COLOR_EXPRESSION = [
  "match",
  ["get", "category"],
  ...Object.entries(PLACE_CATEGORY_COLORS).flat(),
  PLACE_FALLBACK_COLOR,
] as unknown as maplibregl.ExpressionSpecification;

const PLACES_SOURCE_ID = "places";
const PLACES_DOT_LAYER_ID = "place-dots";
const PLACES_ICON_LAYER_ID = "place-icons";
const GEOFENCE_SOURCE_ID = "checkin-geofence";
const GEOFENCE_FILL_LAYER_ID = "checkin-geofence-fill";
const GEOFENCE_OUTLINE_LAYER_ID = "checkin-geofence-outline";
const ROUTE_SOURCE_ID = "route-line";
const ROUTE_LAYER_ID = "route-line-layer";

// Saved co-create routes (CM2/CM3) — one white "casing" layer underneath for
// contrast against any basemap, plus two blue line layers on top of it,
// split by mode only so freedraw keeps reading as a loose dashed sketch while
// drawn/auto read as a real solid path. All three share the MAP_ROUTES_COLOR
// below; a route's optional per-row `color` can still override it.
const MAP_ROUTES_SOURCE_ID = "map-routes";
const MAP_ROUTES_OUTLINE_LAYER_ID = "map-routes-outline";
const MAP_ROUTES_DASHED_LAYER_ID = "map-routes-freedraw";
const MAP_ROUTES_SOLID_LAYER_ID = "map-routes-solid";
// A deeper blue than the old sky-blue (#38bdf8): the light solid line read as
// a river against the streets basemap's water. This darker tone still says
// "walking trail" without being mistaken for water.
const MAP_ROUTES_COLOR = "#1d4ed8";
const MAP_ROUTES_OUTLINE_COLOR = "#ffffff";
// The itinerary path (CM4): straight thin pink dashes between numbered stops.
// It shows the order of the stops, not a way to walk, so it must not look like
// the thick blue routes people draw or the green line that leads to the group.
const TRIP_PATH_SOURCE_ID = "trip-path";
const TRIP_PATH_LAYER_ID = "trip-path-line";
const TRIP_PATH_COLOR = "#be185d";
// The in-progress stroke/vertex list while a tool is active, cleared on
// finalize or cancel.
const DRAW_PREVIEW_SOURCE_ID = "route-draw-preview";
const DRAW_PREVIEW_LAYER_ID = "route-draw-preview-layer";
const DRAW_VERTICES_SOURCE_ID = "route-draw-vertices";
const DRAW_VERTICES_LAYER_ID = "route-draw-vertices-layer";
const DRAW_PREVIEW_COLOR = "#f97316";
// --- Geo helpers (no turf/deps — plain haversine math) ---

const EARTH_RADIUS_M = 6371000;

function toRad(deg: number) {
  return (deg * Math.PI) / 180;
}
function toDeg(rad: number) {
  return (rad * 180) / Math.PI;
}

/** Great-circle distance in meters between two lat/lng points. */
function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/** Destination point given a start, bearing (deg, 0 = north), and distance (m). */
function destinationPoint(lat: number, lng: number, bearingDeg: number, distanceM: number) {
  const angDist = distanceM / EARTH_RADIUS_M;
  const bearing = toRad(bearingDeg);
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angDist) + Math.cos(lat1) * Math.sin(angDist) * Math.cos(bearing),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2),
    );

  return { lat: toDeg(lat2), lng: toDeg(lng2) };
}

/** GeoJSON polygon ring approximating a circle on the sphere. */
function circlePolygon(centerLat: number, centerLng: number, radiusM: number, steps = 64) {
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 360;
    const { lat, lng } = destinationPoint(centerLat, centerLng, angle, radiusM);
    coords.push([lng, lat]);
  }
  return {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "Polygon" as const, coordinates: [coords] },
  };
}

function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function formatRouteLabel(route: WalkingRoute): string {
  const minutes = Math.max(1, Math.ceil(route.durationSeconds / 60));
  return `${formatDistance(route.distanceMeters)} · ${minutes} min walk`;
}

function mapRoutesGeoJson(routes: MapRoute[]) {
  return {
    type: "FeatureCollection" as const,
    features: routes.map((r) => ({
      type: "Feature" as const,
      properties: { id: r.id, mode: r.mode, color: r.color ?? MAP_ROUTES_COLOR },
      geometry: {
        type: "LineString" as const,
        coordinates: r.coordinates.map((p) => [p.lng, p.lat]),
      },
    })),
  };
}

/**
 * Draws the itinerary path, adding its source and layer if the current style
 * lacks them. Loading a style (the first or a later one) drops everything drawn
 * on the last, so the map's style events call this again; until the first style
 * is ready there is nothing to draw on and this does nothing.
 */
function drawTripPath(map: maplibregl.Map, stops: TripStop[]) {
  if (!map.style) return;
  const data = {
    type: "FeatureCollection" as const,
    features:
      stops.length < 2
        ? []
        : [
            {
              type: "Feature" as const,
              properties: {},
              geometry: { type: "LineString" as const, coordinates: stops.map((s) => [s.lng, s.lat]) },
            },
          ],
  };
  const source = map.getSource(TRIP_PATH_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  if (source) {
    source.setData(data);
    return;
  }
  // Undefined until the style has loaded (whatever its type says).
  if (!map.getStyle()) return;
  map.addSource(TRIP_PATH_SOURCE_ID, { type: "geojson", data });
  map.addLayer(
    {
      id: TRIP_PATH_LAYER_ID,
      type: "line",
      source: TRIP_PATH_SOURCE_ID,
      layout: { "line-join": "round" },
      paint: { "line-color": TRIP_PATH_COLOR, "line-width": 2.5, "line-dasharray": [4, 2] },
    },
    // Under the routes people draw, so it never hides one.
    map.getLayer(MAP_ROUTES_OUTLINE_LAYER_ID) ? MAP_ROUTES_OUTLINE_LAYER_ID : undefined,
  );
}

/**
 * One numbered badge per spot. It floats above its spot and ignores the mouse,
 * so a pin or the meeting point underneath still shows its halo, opens its menu
 * and drags. A spot visited more than once gets one badge with every number.
 */
function tripStopMarkers(stops: TripStop[]): maplibregl.Marker[] {
  const spots = new Map<string, { stop: TripStop; numbers: number[]; names: string[] }>();
  stops.forEach((stop, index) => {
    const key = `${stop.lat},${stop.lng}`;
    const spot = spots.get(key) ?? { stop, numbers: [], names: [] };
    spot.numbers.push(index + 1);
    spot.names.push(stop.name);
    spots.set(key, spot);
  });
  return [...spots.values()].map(({ stop, numbers, names }) => {
    const el = document.createElement("div");
    el.className = "flex flex-col items-center drop-shadow";
    // Inline, because MapLibre's own marker styles would win over a class.
    el.style.pointerEvents = "none";
    const badge = document.createElement("div");
    badge.className =
      "flex h-6 min-w-6 items-center justify-center rounded-md border-2 border-white px-1 text-xs font-bold text-white";
    badge.style.backgroundColor = TRIP_PATH_COLOR;
    badge.textContent = numbers.join(" · ");
    // On the badge, because MapLibre relabels the marker element itself.
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", `Trip stop ${numbers.join(", ")}: ${names.join(", ")}`);
    const stem = document.createElement("div");
    stem.className = "h-5 w-0.5";
    stem.style.backgroundColor = TRIP_PATH_COLOR;
    el.append(badge, stem);
    return new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([stop.lng, stop.lat]);
  });
}

// The places each map was last given, so late icons redraw the latest ones.
const lastDrawn = new WeakMap<maplibregl.Map, PlacePin[]>();

/**
 * Puts the places on the map with whichever icons have loaded, then fetches
 * any they still lack and draws them once more when those arrive.
 */
function drawPlaces(map: maplibregl.Map, places: PlacePin[]) {
  const source = map.getSource(PLACES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  addPlaceIcons(map);
  source.setData(placesGeoJson(places));
  void loadPlaceIcons(places).then((added) => {
    // Gone meanwhile (a removed map has no style), or newer places drawn since.
    if (!added || !map.style || map.getSource(PLACES_SOURCE_ID) !== source) return;
    addPlaceIcons(map);
    source.setData(placesGeoJson(lastDrawn.get(map) ?? places));
  });
  lastDrawn.set(map, places);
}

function placesGeoJson(places: PlacePin[]) {
  return {
    type: "FeatureCollection" as const,
    features: places.map((p) => ({
      type: "Feature" as const,
      properties: {
        id: p.id,
        name: p.name,
        category: p.category,
        iconImage: placeIconImage(p),
        address: p.address ?? "",
        openingHours: p.openingHours ?? "",
        liquorHours: p.liquorHours ?? "",
        website: p.website ?? "",
        phone: p.phone ?? "",
        source: p.source,
        rank: p.rank,
        distanceMeters: p.distanceMeters,
      },
      geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
    })),
  };
}

// Distance changes with GPS jitter, but it does not alter a dot's rendered
// position or appearance. Deliberately exclude it so a new query result with
// the same POIs does not make MapLibre replace the entire source.
function placeSourceSignature(places: PlacePin[]) {
  return places
    .map((p) => [p.id, p.lat, p.lng, p.name, p.category, p.icon ?? "", p.address ?? "", p.openingHours ?? "", p.liquorHours ?? "", p.website ?? "", p.phone ?? "", p.source, p.rank].join("\u001f"))
    .sort()
    .join("\u001e");
}

// Place names, addresses and URLs are third-party strings: build the popup with
// textContent and vet the link's protocol rather than interpolating any of it
// into HTML.
function placePopupElement(props: Record<string, unknown>): HTMLElement {
  const str = (key: string) => (typeof props[key] === "string" ? (props[key] as string) : "");
  const wrapper = document.createElement("div");
  wrapper.className = "min-w-40 max-w-56 text-neutral-800";

  const title = document.createElement("p");
  title.className = "font-semibold";
  title.textContent = str("name");
  wrapper.append(title);

  const category = categoryById(str("category"));
  const distance = typeof props.distanceMeters === "number" ? props.distanceMeters : null;
  const meta = document.createElement("p");
  meta.className = "text-xs text-neutral-500";
  meta.textContent = [
    category ? `${category.emoji} ${category.label}` : str("category"),
    distance === null ? "" : formatDistance(distance),
  ]
    .filter(Boolean)
    .join(" · ");
  wrapper.append(meta);

  const addLine = (text: string, className: string) => {
    const line = document.createElement("p");
    line.className = className;
    line.textContent = text;
    wrapper.append(line);
    return line;
  };
  if (str("address")) addLine(str("address"), "mt-1 text-xs text-neutral-600");

  const hours = str("openingHours");
  if (hours) {
    const coordinates = Array.isArray(props.coordinates) ? (props.coordinates as number[]) : [];
    const region = coordinates.length === 2 ? placeRegionAt(coordinates[1], coordinates[0]) : undefined;
    const state = region ? openStateAt(hours, new Date(), region.timeZone) : null;
    const line = addLine("", "mt-1 text-xs text-neutral-500");
    if (state) {
      const badge = document.createElement("span");
      badge.className = state === "open" ? "font-medium text-green-700" : "font-medium text-red-700";
      badge.textContent = state === "open" ? "Open now · " : "Closed now · ";
      line.append(badge);
    }
    line.append(document.createTextNode(hours));
  }
  const liquor = str("liquorHours");
  if (liquor) addLine(`Liquor service: ${liquor}`, "mt-1 text-xs text-neutral-500");

  const phone = str("phone");
  if (/^[+\d][\d\s().-]{5,}$/.test(phone)) {
    const link = document.createElement("a");
    link.className = "mt-1 block text-xs font-medium text-blue-700 underline";
    link.href = `tel:${phone.replace(/[^+\d]/g, "")}`;
    link.textContent = phone;
    wrapper.append(link);
  }

  const website = str("website");
  if (/^https?:\/\//i.test(website)) {
    const link = document.createElement("a");
    link.className = "mt-1 block text-xs font-medium text-blue-700 underline";
    link.href = website;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Website";
    wrapper.append(link);
  }

  const credit = document.createElement("p");
  credit.className = "mt-2 text-[10px] text-neutral-400";
  // Opening hours only ever come from OpenStreetMap, whoever supplied the rest.
  const fromOverture = str("source") === "overture";
  credit.textContent = [
    fromOverture ? "Overture Maps Foundation" : "",
    !fromOverture || str("openingHours") ? "© OpenStreetMap contributors" : "",
    liquor ? "Contains information licensed under the Open Government Licence – British Columbia" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const sources = document.createElement("a");
  sources.className = "ml-1 underline";
  sources.href = "/sources";
  sources.target = "_blank";
  sources.textContent = "Data sources";
  credit.append(" · ", sources);
  wrapper.append(credit);

  return wrapper;
}

// ENTER/EXIT point halos (collabmap.md CM5). Green marks where the group
// gathers to start; red marks where people expect to be left at the end.
const ENTER_GLOW_COLOR = "#22c55e";
const EXIT_GLOW_COLOR = "#ef4444";

// The kind of point an ENTER/EXIT menu attaches to. "base" is the Notion's own
// meeting point; the rest mirror mapPins.kind.
type PointKind = "base" | "start" | "end" | "waypoint" | "custom";

// A soft halo painted behind a point marker to show its ENTER (green) / EXIT
// (red) role. A point that is BOTH gets a split halo — green on one side, red
// on the other. `sizePx` is the halo diameter, sized larger than the dot it
// sits behind so it reads as a ring around it. Returns null for a point with
// neither role, so no ring is drawn.
function glowRingElement(isEnter: boolean, isExit: boolean, sizePx: number): HTMLElement | null {
  if (!isEnter && !isExit) return null;
  const ring = document.createElement("div");
  ring.style.position = "absolute";
  ring.style.left = "50%";
  ring.style.top = "50%";
  ring.style.width = `${sizePx}px`;
  ring.style.height = `${sizePx}px`;
  ring.style.transform = "translate(-50%, -50%)";
  ring.style.borderRadius = "9999px";
  ring.style.filter = "blur(2px)";
  ring.style.pointerEvents = "none";
  ring.style.background =
    isEnter && isExit
      ? `linear-gradient(90deg, ${ENTER_GLOW_COLOR} 0 50%, ${EXIT_GLOW_COLOR} 50% 100%)`
      : isEnter
        ? ENTER_GLOW_COLOR
        : EXIT_GLOW_COLOR;
  return ring;
}

// Wraps a bare dot element in a marker container carrying its ENTER/EXIT halo.
// The dot paints on top of the (larger, blurred) ring so the halo reads as a
// glow around it. `dotPx` is the dot's diameter; the halo is sized ~10px wider.
function pointMarkerElement(dot: HTMLElement, isEnter: boolean, isExit: boolean, dotPx: number): HTMLElement {
  const wrapper = document.createElement("div");
  // Do NOT set position here: MapLibre's own `.maplibregl-marker` rule makes
  // the marker element `position: absolute` and anchors it by a -50% translate
  // of its box. Overriding that to `relative` let the wrapper stretch to the
  // full map width, so the -50% anchor drifted (and shifted with zoom). An
  // explicit dot-sized box keeps the anchor exact; MapLibre's absolute
  // positioning still makes it the containing block for the absolute ring.
  wrapper.style.display = "grid";
  wrapper.style.placeItems = "center";
  wrapper.style.width = `${dotPx}px`;
  wrapper.style.height = `${dotPx}px`;
  const ring = glowRingElement(isEnter, isExit, dotPx + 10);
  if (ring) wrapper.append(ring);
  dot.style.position = "relative";
  dot.style.zIndex = "1";
  wrapper.append(dot);
  return wrapper;
}

// Builds the click-menu shown over a point (collabmap.md CM5). Which buttons
// appear depends on the point's kind and whether the viewer owns the Notion: a
// START pin can only become the ENTER point, an END pin only the EXIT point,
// and everything else (the base and plain waypoint/custom pins) can be either.
// "Delete Point" is offered for real pins — never the base — to any member.
function pointMenuElement(opts: {
  kind: PointKind;
  isOwner: boolean;
  onSetEnter: () => void;
  onSetExit: () => void;
  onDelete: () => void;
}): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "flex min-w-36 flex-col gap-1 text-neutral-800";

  const button = (label: string, tone: "enter" | "exit" | "delete", onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    const toneClass =
      tone === "enter"
        ? "text-green-700 hover:bg-green-50"
        : tone === "exit"
          ? "text-red-700 hover:bg-red-50"
          : "text-neutral-600 hover:bg-neutral-100";
    b.className = `rounded-md px-2 py-1 text-left text-xs font-semibold ${toneClass}`;
    b.textContent = label;
    b.addEventListener("click", onClick);
    wrapper.append(b);
  };

  const canEnter = opts.kind !== "end";
  const canExit = opts.kind !== "start";
  if (opts.isOwner && canEnter) button("Set Enter Point", "enter", opts.onSetEnter);
  if (opts.isOwner && canExit) button("Set Exit Point", "exit", opts.onSetExit);
  if (opts.kind !== "base") button("Delete Point", "delete", opts.onDelete);
  return wrapper;
}

interface RallyMapProps {
  statuses: StatusPin[];
  notions: NotionPin[];
  /** Real-world places, drawn as a dot layer under the pins. */
  places?: PlacePin[];
  /** Called with the visible area once the map has loaded and after every move. */
  onViewChange?: (bounds: Bounds) => void;
  onLocate: (location: { lat: number; lng: number } | null) => void;
  onNotionClick?: (id: string) => void;
  /** Radius (meters) of the draggable radius-selector circle around "you are here". Omit/undefined to hide it. */
  radiusMeters?: number;
  /** Called with the new radius (meters) when the user drags the radius handle. */
  onRadiusChange?: (meters: number) => void;
  /** Actual walking route for the selected Notion. Null/omitted hides it. */
  walkingRoute?: WalkingRoute | null;
  /** Enables Shift+click place selection for the manual Notion creator. */
  pickingMeetingPlace?: boolean;
  onMeetingPlacePick?: (place: MeetingPlacePick) => void;
  /** Collaborative map pins (collabmap.md CM1), rendered colored by kind. */
  mapPins?: MapPin[];
  /** Puts the map into click-to-place mode for the toolbar's "Add Pin" tool. */
  pickingPin?: boolean;
  onMapClick?: (pick: MapPinPick) => void;
  /**
   * Check-in geofence ring (map.md map elements, decided in plan.md §5): the
   * circle at a Notion's place that a member must be inside to check in.
   * It is a target drawn around the *place*, not around the user — nothing
   * here reads or watches the user's location. Omit/null to hide it.
   */
  checkInGeofence?: { lat: number; lng: number; radiusMeters: number } | null;

  /**
   * Saved routes for this Notion's shared map (CM2/CM3, plan.md/collabmap.md),
   * rendered as styled line layers. Omit to hide route rendering entirely
   * (e.g. on the home map, which has no single Notion to attach routes to).
   */
  mapRoutes?: MapRoute[];
  /** Located itinerary steps in order (CM4), drawn as a numbered path. Pass a stable array. */
  tripStops?: TripStop[];
  /** Move the map to this spot and name it. A new object triggers one move; null leaves the camera alone. */
  focus?: MapFocus | null;
  /**
   * Which route-drawing tool is active. Lifted up to the room page's
   * MapToolbar (collabmap.md CM1/CM2) so the pin tool and the route tools
   * share one mutually-exclusive selection instead of each owning its own
   * local state.
   */
  activeTool?: DrawTool;
  /** A finalized freedraw or auto-route path, ready to hand to `mapFeatures.addRoute` (auto still needs a walking-directions call first). */
  onSaveRoute?: (draft: RouteDraft) => void;
  /** Finalized click-to-draw vertices; the caller should road-snap them (`mapFeatures.snapRoute`) before saving. */
  onRequestSnap?: (vertices: { lat: number; lng: number }[]) => void;
  /**
   * Live road-snapping for the click-to-draw tool: given the anchor points
   * confirmed so far, resolves the road/path-snapped polyline through them
   * (or null on failure). Called once each time an anchor is dropped (a
   * click) — never while just hovering, so this can't be hammered by mouse
   * movement between clicks. The line between the last confirmed anchor and
   * the live cursor is a plain straight tail until the next click locks it
   * in. Anchors are only used to shape the path; they're never saved as
   * their own points.
   */
  onPreviewRoute?: (waypoints: { lat: number; lng: number }[]) => Promise<{ lat: number; lng: number }[] | null>;

  /**
   * The Notion's own meeting point, drawn as a distinct larger marker with the
   * ENTER/EXIT halos (collabmap.md CM5). Omit on the home map, which has no
   * single Notion. `color` typically follows the Notion's mood/type.
   */
  notionBase?: { lat: number; lng: number; color: string; label?: string };
  /** True when the viewer owns this Notion — gates dragging the base marker and the Set Enter/Exit menu items. */
  isOwner?: boolean;
  /** Which point is the ENTER / EXIT point: a `mapPins` id, or the literal "base". Defaults to "base". */
  enterRef?: string;
  exitRef?: string;
  /** Owner dragged the base marker to a new spot. */
  onMoveBase?: (pick: { lat: number; lng: number }) => void;
  /** Menu action: make this point (a pin id, or "base") the ENTER / EXIT point. */
  onSetEnterPoint?: (ref: string) => void;
  onSetExitPoint?: (ref: string) => void;
  /** Menu action: delete this pin (never fired for the base). */
  onDeletePin?: (pinId: string) => void;

  /**
   * Ask the map to frame a set of `[lng, lat]` points (collabmap.md CM6): the
   * discovery map fits a tapped Notion's plan — its base, pins, and routes — so
   * the whole thing is on screen. A new array reference triggers one fit; pass
   * null/empty to leave the camera alone.
   */
  fitBounds?: [number, number][] | null;
}

export default function RallyMap({
  statuses,
  notions,
  places,
  onViewChange,
  onLocate,
  onNotionClick,
  radiusMeters,
  onRadiusChange,
  walkingRoute,
  pickingMeetingPlace,
  onMeetingPlacePick,
  mapPins,
  pickingPin,
  onMapClick,
  checkInGeofence,
  mapRoutes,
  tripStops,
  focus,
  activeTool = "none",
  onSaveRoute,
  onRequestSnap,
  onPreviewRoute,
  notionBase,
  isOwner,
  enterRef,
  exitRef,
  onMoveBase,
  onSetEnterPoint,
  onSetExitPoint,
  onDeletePin,
  fitBounds,
}: RallyMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const youMarkerRef = useRef<maplibregl.Marker | null>(null);
  const youLocationRef = useRef<{ lat: number; lng: number } | null>(null);
  const notionMarkersRef = useRef<maplibregl.Marker[]>([]);
  const mapPinMarkersRef = useRef<maplibregl.Marker[]>([]);
  const radiusHandleRef = useRef<maplibregl.Marker | null>(null);
  const routeLabelRef = useRef<maplibregl.Marker | null>(null);
  const skipNextMapClickRef = useRef(false);

  const onLocateRef = useRef(onLocate);
  onLocateRef.current = onLocate;
  const onRadiusChangeRef = useRef(onRadiusChange);
  onRadiusChangeRef.current = onRadiusChange;
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;
  const placesRef = useRef(places);
  placesRef.current = places;
  const onViewChangeRef = useRef(onViewChange);
  onViewChangeRef.current = onViewChange;
  const placePopupRef = useRef<maplibregl.Popup | null>(null);
  const placeSourceSignatureRef = useRef<string | null>(null);
  const radiusMetersRef = useRef(radiusMeters);
  radiusMetersRef.current = radiusMeters;
  const walkingRouteRef = useRef(walkingRoute);
  walkingRouteRef.current = walkingRoute;
  const pickingMeetingPlaceRef = useRef(pickingMeetingPlace);
  pickingMeetingPlaceRef.current = pickingMeetingPlace;
  const onMeetingPlacePickRef = useRef(onMeetingPlacePick);
  onMeetingPlacePickRef.current = onMeetingPlacePick;
  const pickingPinRef = useRef(pickingPin);
  pickingPinRef.current = pickingPin;
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  const checkInGeofenceRef = useRef(checkInGeofence);
  checkInGeofenceRef.current = checkInGeofence;
  const mapRoutesRef = useRef(mapRoutes);
  mapRoutesRef.current = mapRoutes;
  const tripStopsRef = useRef(tripStops);
  tripStopsRef.current = tripStops;
  const hasFocusedRef = useRef(false);
  const onSaveRouteRef = useRef(onSaveRoute);
  onSaveRouteRef.current = onSaveRoute;
  const onRequestSnapRef = useRef(onRequestSnap);
  onRequestSnapRef.current = onRequestSnap;
  const routeLabelMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());

  // ENTER/EXIT points + base marker (collabmap.md CM5). The base marker is a
  // distinct, draggable (owner-only) marker for the Notion's own location;
  // `pointMenuPopupRef` is the click-menu shared by it and the pins.
  const baseMarkerRef = useRef<maplibregl.Marker | null>(null);
  const pointMenuPopupRef = useRef<maplibregl.Popup | null>(null);
  const notionBaseRef = useRef(notionBase);
  notionBaseRef.current = notionBase;
  const isOwnerRef = useRef(isOwner);
  isOwnerRef.current = isOwner;
  const onMoveBaseRef = useRef(onMoveBase);
  onMoveBaseRef.current = onMoveBase;
  const onSetEnterPointRef = useRef(onSetEnterPoint);
  onSetEnterPointRef.current = onSetEnterPoint;
  const onSetExitPointRef = useRef(onSetExitPoint);
  onSetExitPointRef.current = onSetExitPoint;
  const onDeletePinRef = useRef(onDeletePin);
  onDeletePinRef.current = onDeletePin;

  // Co-create route drawing (CM2/CM3). `activeTool` (a prop, lifted to the
  // room page's MapToolbar) is mirrored into a ref so the map's event
  // handlers — registered once on mount — always see the latest value
  // without having to be re-attached.
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const isFreedrawingRef = useRef(false);
  const freedrawPointsRef = useRef<{ lat: number; lng: number }[]>([]);
  const drawVerticesRef = useRef<{ lat: number; lng: number }[]>([]);
  const autoPointsRef = useRef<{ lat: number; lng: number }[]>([]);
  // Live road-snap preview for the "draw" tool (see onPreviewRoute above).
  // The routing provider is only ever called when an anchor is dropped
  // (a click), never on hover — hovering only redraws a cheap client-side
  // straight line, so the provider sees at most one request per click no
  // matter how long or how fast the mouse moves in between. `previewSeqRef`
  // discards a slow response that resolves after a newer click superseded
  // it; `committedPreviewCoordsRef` holds the last snapped shape through the
  // anchors confirmed so far, which the hover tail is drawn on top of.
  const onPreviewRouteRef = useRef(onPreviewRoute);
  onPreviewRouteRef.current = onPreviewRoute;
  const previewSeqRef = useRef(0);
  const committedPreviewCoordsRef = useRef<{ lat: number; lng: number }[]>([]);

  // Renders the radius circle (and its drag handle) around `center` at `meters`.
  // Called on init, on you-marker moves, and whenever radiusMeters changes.
  const renderRadiusCircle = (map: maplibregl.Map, center: { lat: number; lng: number } | null, meters: number | undefined) => {
    // A ResizeObserver and geolocation can both fire before MapLibre has
    // installed the style sources. In that interval getSource throws instead
    // of returning undefined. isStyleLoaded() also dips back to false whenever
    // the map is fetching tiles (after a pan/zoom), so don't just bail and
    // forget — re-run once the map next goes idle, reading the latest refs so
    // a newer value wins.
    if (!map.isStyleLoaded()) {
      map.once("idle", () => renderRadiusCircle(map, youLocationRef.current, radiusMetersRef.current));
      return;
    }
    const source = map.getSource(RADIUS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (!source) return;

    if (!center || !meters || meters <= 0) {
      source.setData({ type: "FeatureCollection", features: [] });
      radiusHandleRef.current?.remove();
      radiusHandleRef.current = null;
      return;
    }

    source.setData({ type: "FeatureCollection", features: [circlePolygon(center.lat, center.lng, meters)] });

    const handlePos = destinationPoint(center.lat, center.lng, 90, meters);
    if (!radiusHandleRef.current) {
      const el = document.createElement("div");
      el.className = "h-4 w-4 rounded-full border-2 border-white bg-amber-500 shadow cursor-ew-resize";
      const handle = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat([handlePos.lng, handlePos.lat])
        .addTo(map);

      handle.on("drag", () => {
        const c = youLocationRef.current;
        if (!c) return;
        const { lat, lng } = handle.getLngLat();
        const r = haversineMeters(c.lat, c.lng, lat, lng);
        source.setData({ type: "FeatureCollection", features: [circlePolygon(c.lat, c.lng, r)] });
      });
      handle.on("dragend", () => {
        const c = youLocationRef.current;
        if (!c) return;
        const { lat, lng } = handle.getLngLat();
        const r = Math.max(1, haversineMeters(c.lat, c.lng, lat, lng));
        // Snap the handle back onto the due-east point of the final radius.
        const snapped = destinationPoint(c.lat, c.lng, 90, r);
        handle.setLngLat([snapped.lng, snapped.lat]);
        source.setData({ type: "FeatureCollection", features: [circlePolygon(c.lat, c.lng, r)] });
        onRadiusChangeRef.current?.(r);
      });

      radiusHandleRef.current = handle;
    } else {
      radiusHandleRef.current.setLngLat([handlePos.lng, handlePos.lat]);
    }
  };

  // Renders the check-in geofence ring around a Notion's place.
  const renderGeofence = (
    map: maplibregl.Map,
    fence: { lat: number; lng: number; radiusMeters: number } | null | undefined,
  ) => {
    if (!map.isStyleLoaded()) {
      map.once("idle", () => renderGeofence(map, checkInGeofenceRef.current));
      return;
    }
    const source = map.getSource(GEOFENCE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (!source) return;

    if (!fence || fence.radiusMeters <= 0) {
      source.setData({ type: "FeatureCollection", features: [] });
      return;
    }
    source.setData({
      type: "FeatureCollection",
      features: [circlePolygon(fence.lat, fence.lng, fence.radiusMeters)],
    });
  };

  // Renders the provider's pedestrian path and ETA. No straight-line fallback:
  // a missing route is more honest than a guessed walk through buildings.
  const renderRoute = (map: maplibregl.Map, route: WalkingRoute | null | undefined) => {
    if (!map.isStyleLoaded()) {
      map.once("idle", () => renderRoute(map, walkingRouteRef.current));
      return;
    }
    const source = map.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (!source) return;

    if (!route || route.coordinates.length < 2) {
      source.setData({ type: "FeatureCollection", features: [] });
      routeLabelRef.current?.remove();
      routeLabelRef.current = null;
      return;
    }

    source.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: route.coordinates,
          },
        },
      ],
    });

    const midpoint = route.coordinates[Math.floor(route.coordinates.length / 2)];
    if (!midpoint) return;

    if (!routeLabelRef.current) {
      const el = document.createElement("div");
      el.className =
        "rounded-full bg-white px-2 py-0.5 text-xs font-medium text-neutral-800 shadow border border-neutral-200 whitespace-nowrap pointer-events-none";
      routeLabelRef.current = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([midpoint[0], midpoint[1]])
        .addTo(map);
    } else {
      routeLabelRef.current.setLngLat([midpoint[0], midpoint[1]]);
    }
    routeLabelRef.current.getElement().textContent = formatRouteLabel(route);
  };

  // Renders every saved co-create route plus a distance/ETA label on each
  // drawn/auto one (freedraw never gets a label — it was never measured).
  const renderMapRoutes = (map: maplibregl.Map, routes: MapRoute[]) => {
    if (!map.isStyleLoaded()) {
      map.once("idle", () => renderMapRoutes(map, mapRoutesRef.current ?? []));
      return;
    }
    const source = map.getSource(MAP_ROUTES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData(mapRoutesGeoJson(routes));

    const markers = routeLabelMarkersRef.current;
    const seen = new Set<string>();
    for (const r of routes) {
      if (r.mode === "freedraw" || r.distanceMeters == null || r.durationSeconds == null) continue;
      const midpoint = r.coordinates[Math.floor(r.coordinates.length / 2)];
      if (!midpoint) continue;
      seen.add(r.id);
      const text = formatRouteLabel({ coordinates: [], distanceMeters: r.distanceMeters, durationSeconds: r.durationSeconds });
      let marker = markers.get(r.id);
      if (!marker) {
        const el = document.createElement("div");
        el.className =
          "rounded-full bg-white px-2 py-0.5 text-xs font-medium text-neutral-800 shadow border border-neutral-200 whitespace-nowrap pointer-events-none";
        marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([midpoint.lng, midpoint.lat])
          .addTo(map);
        markers.set(r.id, marker);
      } else {
        marker.setLngLat([midpoint.lng, midpoint.lat]);
      }
      marker.getElement().textContent = text;
    }
    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    }
  };

  // Opens the ENTER/EXIT point menu over a clicked point (collabmap.md CM5).
  // `ref` is a mapPins id or the literal "base"; the menu's buttons and its
  // permissions are decided by `pointMenuElement` from the point's kind and
  // whether the viewer owns the Notion. Reads the callback/owner refs live so
  // the once-registered marker click handlers always see current values.
  const openPointMenu = (map: maplibregl.Map, lngLat: [number, number], ref: string, kind: PointKind) => {
    // The menu is a room-editing affordance. Where none of its actions are
    // wired (the read-only discovery-map preview), it never opens.
    if (!onSetEnterPointRef.current && !onSetExitPointRef.current && !onDeletePinRef.current) return;
    const owner = isOwnerRef.current === true;
    const canEnter = kind !== "end";
    const canExit = kind !== "start";
    const hasActions = (owner && (canEnter || canExit)) || kind !== "base";
    if (!hasActions) return;

    placePopupRef.current?.remove();
    placePopupRef.current = null;
    pointMenuPopupRef.current?.remove();

    const close = () => {
      pointMenuPopupRef.current?.remove();
      pointMenuPopupRef.current = null;
    };
    const content = pointMenuElement({
      kind,
      isOwner: owner,
      onSetEnter: () => {
        onSetEnterPointRef.current?.(ref);
        close();
      },
      onSetExit: () => {
        onSetExitPointRef.current?.(ref);
        close();
      },
      onDelete: () => {
        if (ref !== "base") onDeletePinRef.current?.(ref);
        close();
      },
    });
    pointMenuPopupRef.current = new maplibregl.Popup({ offset: 16, closeButton: false })
      .setLngLat(lngLat)
      .setDOMContent(content)
      .addTo(map);
  };

  // Clears the in-progress stroke/vertex preview (not the saved routes layer).
  const clearDrawPreview = (map: maplibregl.Map) => {
    if (!map.isStyleLoaded()) return;
    const previewSource = map.getSource(DRAW_PREVIEW_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    previewSource?.setData({ type: "FeatureCollection", features: [] });
    const verticesSource = map.getSource(DRAW_VERTICES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    verticesSource?.setData({ type: "FeatureCollection", features: [] });
  };

  // Cancels whatever tool is mid-stroke: dropped on tool switch, Escape, or
  // right after a finalize hands its points off to the caller.
  const resetDrawState = (map: maplibregl.Map) => {
    isFreedrawingRef.current = false;
    freedrawPointsRef.current = [];
    drawVerticesRef.current = [];
    autoPointsRef.current = [];
    previewSeqRef.current++;
    committedPreviewCoordsRef.current = [];
    map.dragPan.enable();
    clearDrawPreview(map);
  };

  const finalizeDraw = (map: maplibregl.Map) => {
    const vertices = drawVerticesRef.current;
    resetDrawState(map);
    if (vertices.length >= 2) onRequestSnapRef.current?.(vertices);
  };

  // Map init + geolocation. Runs once.
  useEffect(() => {
    if (!containerRef.current) return;

    const key = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    const style = key
      ? `https://api.maptiler.com/maps/streets-v2/style.json?key=${key}`
      : {
          version: 8 as const,
          sources: {},
          layers: [{ id: "background", type: "background" as const, paint: { "background-color": "#e5e7eb" } }],
        };

    const map = new maplibregl.Map({
      container: containerRef.current,
      // No style yet: `startMap` below adds it once we know where to open.
      center: [INITIAL_MAP_CENTER.lng, INITIAL_MAP_CENTER.lat],
      zoom: 2,
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mapRef.current = map;

    // MapTiler bills per tile, and flying from the world view to the user used
    // to load every zoom level on the way (about 60% of a visit's tiles). So
    // nothing downloads until the first location fix, a refusal, or a timeout.
    let mapStarted = false;
    const startMap = () => {
      if (mapStarted) return;
      mapStarted = true;
      clearTimeout(locationWaitTimer);
      // In a plan's room, its meeting point is a better start than the whole world.
      const base = notionBaseRef.current;
      if (!youLocationRef.current && !hasFocusedRef.current && base) {
        map.jumpTo({ center: [base.lng, base.lat], zoom: USER_ZOOM });
      }
      map.setStyle(style);
    };
    const locationWaitTimer = setTimeout(startMap, LOCATION_WAIT_MS);

    // The Notion room lets its sidebar grow and shrink. Keep MapLibre's
    // canvas aligned with the remaining map pane whenever that happens.
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);

    // Draggable, so Ctrl+click (wired below) can override an inaccurate or
    // IP-based geolocation fix for testing. Real device GPS still drives the
    // initial placement.
    const placeYouMarker = (lat: number, lng: number) => {
      youLocationRef.current = { lat, lng };
      if (youMarkerRef.current) {
        youMarkerRef.current.setLngLat([lng, lat]);
      } else {
        const el = document.createElement("div");
        // A conventional blue drop-pin is deliberately unlike the round
        // Notion, presence, and venue dots. It uses inline SVG rather than a
        // rotated CSS square, which can disappear inside MapLibre's marker
        // wrapper when its transforms are composed.
        el.className = "h-10 w-8 cursor-grab drop-shadow-md";
        el.setAttribute("aria-label", "Your location");
        el.setAttribute("role", "img");
        el.innerHTML = `<svg viewBox="0 0 32 40" class="h-full w-full" aria-hidden="true"><path d="M16 1C8.7 1 3 6.7 3 14c0 9.8 13 25 13 25S29 23.8 29 14C29 6.7 23.3 1 16 1Z" fill="#2563eb" stroke="#ffffff" stroke-width="3"/><circle cx="16" cy="14" r="4.5" fill="#ffffff"/></svg>`;
        const marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([lng, lat]).addTo(map);
        marker.on("dragend", () => {
          const pos = marker.getLngLat();
          youLocationRef.current = { lat: pos.lat, lng: pos.lng };
          onLocateRef.current({ lat: pos.lat, lng: pos.lng });
          if (mapLoadedRef.current) {
            renderRadiusCircle(map, youLocationRef.current, radiusMetersRef.current);
            renderRoute(map, walkingRouteRef.current);
          }
        });
        youMarkerRef.current = marker;
      }
      if (mapLoadedRef.current) {
        renderRadiusCircle(map, youLocationRef.current, radiusMetersRef.current);
        renderRoute(map, walkingRouteRef.current);
      }
    };

    map.on("click", (e) => {
      if (skipNextMapClickRef.current) {
        skipNextMapClickRef.current = false;
        return;
      }
      const tool = activeToolRef.current;
      if (tool === "draw") {
        const point = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        drawVerticesRef.current = [...drawVerticesRef.current, point];
        const anchors = drawVerticesRef.current;
        const verticesSource = map.getSource(DRAW_VERTICES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
        verticesSource?.setData({
          type: "FeatureCollection",
          features: anchors.map((p) => ({
            type: "Feature" as const,
            properties: {},
            geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
          })),
        });

        // A new anchor invalidates any in-flight snap from a previous click —
        // its result would no longer match the current anchor list.
        const seq = ++previewSeqRef.current;
        if (anchors.length < 2) {
          committedPreviewCoordsRef.current = [];
          return;
        }
        // Dropping an anchor is the ONLY thing that calls the routing
        // provider for this tool — hovering never does (see the mousemove
        // handler below) — so the provider sees at most one request per
        // click no matter how the mouse moves in between.
        if (!onPreviewRouteRef.current) {
          committedPreviewCoordsRef.current = anchors;
          return;
        }
        onPreviewRouteRef.current(anchors).then((snapped) => {
          if (previewSeqRef.current !== seq) return; // superseded by a later click
          committedPreviewCoordsRef.current = snapped && snapped.length >= 2 ? snapped : anchors;
          // Re-read from the ref, not the closed-over `map`: this callback
          // resolves later, and by then the map may have been torn down
          // (unmount, navigating away mid-request) — `map.remove()` leaves
          // the old `map` object's internals in a state where `.getSource`
          // throws instead of just being missing, so a null-checked ref is
          // the only safe way to touch the map from inside an awaited call.
          const currentMap = mapRef.current;
          if (!currentMap) return;
          const previewSource = currentMap.getSource(DRAW_PREVIEW_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
          previewSource?.setData({
            type: "FeatureCollection",
            features: [{
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: committedPreviewCoordsRef.current.map((p) => [p.lng, p.lat]),
              },
            }],
          });
        });
        return;
      }
      if (tool === "auto") {
        const point = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        const verticesSource = map.getSource(DRAW_VERTICES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
        if (autoPointsRef.current.length === 0) {
          autoPointsRef.current = [point];
          verticesSource?.setData({
            type: "FeatureCollection",
            features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [point.lng, point.lat] } }],
          });
        } else {
          const first = autoPointsRef.current[0];
          resetDrawState(map);
          onSaveRouteRef.current?.({ mode: "auto", coordinates: [first, point] });
        }
        return;
      }
      // Freedraw only responds to a Shift+drag (mousedown/mousemove/mouseup
      // below), never a plain click.
      if (tool === "freedraw") return;
      // The explicit picker mode makes a regular click reliable on touchpads
      // and browsers that do not preserve Shift on a MapLibre click event.
      // Shift+click remains supported; Ctrl+click still moves only "you".
      if (pickingMeetingPlaceRef.current) {
        onMeetingPlacePickRef.current?.({
          lat: e.lngLat.lat,
          lng: e.lngLat.lng,
          name: `Dropped pin · ${e.lngLat.lat.toFixed(4)}, ${e.lngLat.lng.toFixed(4)}`,
        });
        return;
      }
      if (pickingPinRef.current) {
        onMapClickRef.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
        return;
      }
      if (!e.originalEvent.ctrlKey) return;
      placeYouMarker(e.lngLat.lat, e.lngLat.lng);
      onLocateRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });

    // Freedraw: Shift+drag sketches a raw, never-snapped path.
    map.on("mousedown", (e) => {
      if (activeToolRef.current !== "freedraw" || !e.originalEvent.shiftKey) return;
      e.preventDefault();
      isFreedrawingRef.current = true;
      map.dragPan.disable();
      freedrawPointsRef.current = [{ lat: e.lngLat.lat, lng: e.lngLat.lng }];
    });

    map.on("mousemove", (e) => {
      const tool = activeToolRef.current;
      if (tool === "freedraw") {
        if (!isFreedrawingRef.current) return;
        const point = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        const last = freedrawPointsRef.current[freedrawPointsRef.current.length - 1];
        // Throttle by distance rather than time — keeps the point count
        // reasonable regardless of frame rate or drag speed.
        if (last && haversineMeters(last.lat, last.lng, point.lat, point.lng) < 3) return;
        freedrawPointsRef.current = [...freedrawPointsRef.current, point];
        const source = map.getSource(DRAW_PREVIEW_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
        source?.setData({
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: freedrawPointsRef.current.map((p) => [p.lng, p.lat]) },
          }],
        });
        return;
      }
      if (tool === "draw" && drawVerticesRef.current.length > 0) {
        // Hovering never calls the routing provider — only a click (above)
        // does. This just extends whatever was last snapped with a plain
        // straight "still deciding" tail to the cursor, so the mouse always
        // gets an immediate response with zero network cost.
        const hover = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        const committed = committedPreviewCoordsRef.current;
        const base = committed.length >= 2 ? committed : drawVerticesRef.current;
        const source = map.getSource(DRAW_PREVIEW_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
        source?.setData({
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: [...base, hover].map((p) => [p.lng, p.lat]) },
          }],
        });
        return;
      }
      if (tool === "auto" && autoPointsRef.current.length === 1) {
        const a = autoPointsRef.current[0];
        const source = map.getSource(DRAW_PREVIEW_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
        source?.setData({
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: [[a.lng, a.lat], [e.lngLat.lng, e.lngLat.lat]] },
          }],
        });
      }
    });

    map.on("mouseup", () => {
      if (activeToolRef.current !== "freedraw" || !isFreedrawingRef.current) return;
      const points = freedrawPointsRef.current;
      resetDrawState(map);
      if (points.length >= 2) onSaveRouteRef.current?.({ mode: "freedraw", coordinates: points });
    });

    // Double-click finalizes a click-to-draw path (Enter does too — see the
    // keydown listener in the effect below). Zoom-on-dblclick is disabled
    // for the duration of that tool (see the activeTool effect) so this
    // isn't fighting MapLibre's own handler.
    map.on("dblclick", (e) => {
      if (activeToolRef.current !== "draw") return;
      e.preventDefault();
      finalizeDraw(map);
    });

    // A replaced style fires "style.load"; one patched in place only fires
    // "styledata", which is frequent, so that one just checks the path is there.
    map.on("style.load", () => drawTripPath(map, tripStopsRef.current ?? []));
    map.on("styledata", () => {
      if (!map.getSource(TRIP_PATH_SOURCE_ID)) drawTripPath(map, tripStopsRef.current ?? []);
    });

    map.on("load", () => {
      // Real venues, added first so they sit under presence and Notion pins.
      // Unclustered: they are the map's context layer, and clustering them
      // would compete with the presence clusters above.
      map.addSource(PLACES_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: PLACES_DOT_LAYER_ID,
        type: "circle",
        source: PLACES_SOURCE_ID,
        paint: {
          "circle-color": PLACE_COLOR_EXPRESSION,
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 14, 4, 17, 7],
          "circle-opacity": 0.9,
          "circle-stroke-width": 1,
          "circle-stroke-color": "#ffffff",
        },
      });
      // Category icons over the dots once zoomed in. Icons that would collide
      // are skipped (best-ranked first), and their dot still shows and taps.
      // The keyless fallback style ships no `glyphs`, and a text field without
      // them is a style error, so names only come with a real basemap.
      const withNames = Boolean(map.getStyle().glyphs);
      map.addLayer({
        id: PLACES_ICON_LAYER_ID,
        type: "symbol",
        source: PLACES_SOURCE_ID,
        minzoom: 13,
        layout: {
          "icon-image": ["get", "iconImage"],
          "icon-size": ["interpolate", ["linear"], ["zoom"], 13, 0.55, 16, 0.75, 18, 0.9],
          "icon-allow-overlap": false,
          // Lowest key is placed first, so the best-ranked place wins a clash.
          "symbol-sort-key": ["-", 0, ["get", "rank"]],
          ...(withNames
            ? {
                // Names only once zoomed in enough for them not to pile up.
                "text-field": ["step", ["zoom"], "", 14, ["get", "name"]],
                "text-size": 11,
                "text-offset": [0, 1.2],
                "text-anchor": "top",
                "text-max-width": 8,
                "text-optional": true,
              }
            : {}),
        },
        paint: withNames
          ? { "text-color": "#404040", "text-halo-color": "#ffffff", "text-halo-width": 1.2 }
          : {},
      });
      hideBasemapPlaceIcons(map);

      map.on("click", [PLACES_DOT_LAYER_ID, PLACES_ICON_LAYER_ID], (e) => {
        const feature = e.features?.[0];
        if (!feature || feature.geometry.type !== "Point") return;
        if (pickingMeetingPlaceRef.current) {
          e.preventDefault();
          skipNextMapClickRef.current = true;
          const name = typeof feature.properties?.name === "string" ? feature.properties.name : "Selected place";
          const [lng, lat] = feature.geometry.coordinates as [number, number];
          onMeetingPlacePickRef.current?.({ lat, lng, name });
          return;
        }
        placePopupRef.current?.remove();
        placePopupRef.current = new maplibregl.Popup({ offset: 10, closeButton: false })
          .setLngLat(feature.geometry.coordinates as [number, number])
          .setDOMContent(
            placePopupElement({ ...feature.properties, coordinates: feature.geometry.coordinates }),
          )
          .addTo(map);
      });
      map.on("mouseenter", [PLACES_DOT_LAYER_ID, PLACES_ICON_LAYER_ID], () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", [PLACES_DOT_LAYER_ID, PLACES_ICON_LAYER_ID], () => (map.getCanvas().style.cursor = ""));

      // Clustered presence layer for `statuses`.
      map.addSource(STATUSES_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        cluster: true,
        clusterMaxZoom: 16,
        clusterRadius: 50,
      });
      map.addLayer({
        id: CLUSTERS_LAYER_ID,
        type: "circle",
        source: STATUSES_SOURCE_ID,
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#4b5563",
          "circle-opacity": 0.85,
          "circle-radius": ["step", ["get", "point_count"], 14, 10, 18, 25, 24],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });
      map.addLayer({
        id: CLUSTER_COUNT_LAYER_ID,
        type: "symbol",
        source: STATUSES_SOURCE_ID,
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-size": 12,
        },
        paint: { "text-color": "#ffffff" },
      });
      map.addLayer({
        id: UNCLUSTERED_LAYER_ID,
        type: "circle",
        source: STATUSES_SOURCE_ID,
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": "#2563eb",
          "circle-opacity": 0.16,
          // The server only gives the middle of an area (convex/geo.ts), so draw
          // the area, about 300 m around, and not a dot that looks like an exact
          // spot. The radius doubles with each zoom level, like the map does.
          "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 10, 6, 20, 6144],
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#2563eb",
          "circle-stroke-opacity": 0.45,
        },
      });

      map.on("click", CLUSTERS_LAYER_ID, (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: [CLUSTERS_LAYER_ID] });
        const clusterId = features[0]?.properties?.cluster_id;
        const source = map.getSource(STATUSES_SOURCE_ID) as maplibregl.GeoJSONSource;
        if (clusterId == null) return;
        source
          .getClusterExpansionZoom(clusterId)
          .then((zoom) => {
            const geom = features[0].geometry;
            if (geom.type !== "Point") return;
            map.easeTo({ center: geom.coordinates as [number, number], zoom: zoom ?? map.getZoom() + 1 });
          })
          .catch(() => {});
      });
      map.on("mouseenter", CLUSTERS_LAYER_ID, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", CLUSTERS_LAYER_ID, () => (map.getCanvas().style.cursor = ""));

      // Radius-selector circle.
      map.addSource(RADIUS_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: RADIUS_FILL_LAYER_ID,
        type: "fill",
        source: RADIUS_SOURCE_ID,
        paint: { "fill-color": "#f59e0b", "fill-opacity": 0.1 },
      });
      map.addLayer({
        id: RADIUS_OUTLINE_LAYER_ID,
        type: "line",
        source: RADIUS_SOURCE_ID,
        paint: { "line-color": "#f59e0b", "line-width": 2 },
      });

      // Check-in geofence ring. Green and dashed so it reads as "arrive here",
      // distinct from the solid amber radius selector centered on the user.
      map.addSource(GEOFENCE_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: GEOFENCE_FILL_LAYER_ID,
        type: "fill",
        source: GEOFENCE_SOURCE_ID,
        paint: { "fill-color": "#16a34a", "fill-opacity": 0.08 },
      });
      map.addLayer({
        id: GEOFENCE_OUTLINE_LAYER_ID,
        type: "line",
        source: GEOFENCE_SOURCE_ID,
        paint: { "line-color": "#16a34a", "line-width": 2, "line-dasharray": [2, 2] },
      });

      // Route/ETA line.
      map.addSource(ROUTE_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: ROUTE_LAYER_ID,
        type: "line",
        source: ROUTE_SOURCE_ID,
        layout: { "line-cap": "round" },
        paint: { "line-color": "#16a34a", "line-width": 3, "line-dasharray": [1, 1.5] },
      });

      // Saved co-create routes (CM2/CM3) — one source; a white casing layer
      // underneath for contrast against any basemap, then sky-blue on top,
      // split into a dashed layer (freedraw only) and a solid layer
      // (everything road-snapped/generated) so the two still read
      // differently without needing a different color.
      map.addSource(MAP_ROUTES_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: MAP_ROUTES_OUTLINE_LAYER_ID,
        type: "line",
        source: MAP_ROUTES_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": MAP_ROUTES_OUTLINE_COLOR, "line-width": 6 },
      });
      map.addLayer({
        id: MAP_ROUTES_DASHED_LAYER_ID,
        type: "line",
        source: MAP_ROUTES_SOURCE_ID,
        filter: ["==", ["get", "mode"], "freedraw"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 4, "line-dasharray": [2, 1.5] },
      });
      map.addLayer({
        id: MAP_ROUTES_SOLID_LAYER_ID,
        type: "line",
        source: MAP_ROUTES_SOURCE_ID,
        filter: ["!=", ["get", "mode"], "freedraw"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 4 },
      });

      // In-progress draw preview: the rubber-band stroke/line plus
      // click-to-draw vertex dots. Cleared on finalize or cancel.
      map.addSource(DRAW_PREVIEW_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: DRAW_PREVIEW_LAYER_ID,
        type: "line",
        source: DRAW_PREVIEW_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": DRAW_PREVIEW_COLOR, "line-width": 2, "line-dasharray": [1, 1] },
      });
      map.addSource(DRAW_VERTICES_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: DRAW_VERTICES_LAYER_ID,
        type: "circle",
        source: DRAW_VERTICES_SOURCE_ID,
        paint: { "circle-color": DRAW_PREVIEW_COLOR, "circle-radius": 4, "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" },
      });

      mapLoadedRef.current = true;

      const reportView = () => {
        const bounds = map.getBounds();
        onViewChangeRef.current?.({
          south: bounds.getSouth(),
          west: bounds.getWest(),
          north: bounds.getNorth(),
          east: bounds.getEast(),
        });
      };
      map.on("moveend", reportView);
      map.on("resize", reportView);
      reportView();

      // Paint with whatever data has arrived by now.
      const statusesSource = map.getSource(STATUSES_SOURCE_ID) as maplibregl.GeoJSONSource;
      statusesSource.setData({
        type: "FeatureCollection",
        features: statusesRef.current.map((s) => ({
          type: "Feature" as const,
          properties: { id: s.id, name: s.name, mood: s.mood },
          geometry: { type: "Point" as const, coordinates: [s.lng, s.lat] },
        })),
      });
      drawPlaces(map, placesRef.current ?? []);
      placeSourceSignatureRef.current = placeSourceSignature(placesRef.current ?? []);
      renderRadiusCircle(map, youLocationRef.current, radiusMetersRef.current);
      renderRoute(map, walkingRouteRef.current);
      renderGeofence(map, checkInGeofenceRef.current);
      renderMapRoutes(map, mapRoutesRef.current ?? []);
    });

    let hasLocated = false;
    // GPS/network fixes jitter by tens of meters between readings even while
    // stationary. Reporting every jitter up to onLocate churns every query
    // keyed on location (nearby people, open Notions, …), which briefly go
    // undefined mid-resubscribe and flash their pins/panels empty. The blue
    // marker still tracks every reading below; only the reported location is
    // debounced by distance.
    const LOCATION_REPORT_THRESHOLD_METERS = 15;
    let lastReportedLocation: { lat: number; lng: number } | null = null;
    const geolocationWatchId =
      typeof navigator !== "undefined" && navigator.geolocation
        ? navigator.geolocation.watchPosition(
            (pos) => {
              const { latitude, longitude } = pos.coords;
              // Follow the user only for the initial fix. Later GPS readings
              // keep the blue pin accurate without stealing a map view the
              // person has panned to deliberately.
              if (!hasLocated) {
                // A jump, not a flight: see `startMap`. Skipped if they already
                // asked to see a place, so a slow first fix can't pull them away.
                if (!hasFocusedRef.current) map.jumpTo({ center: [longitude, latitude], zoom: USER_ZOOM });
                hasLocated = true;
              }
              placeYouMarker(latitude, longitude);
              startMap();
              const movedMeters = lastReportedLocation
                ? haversineMeters(lastReportedLocation.lat, lastReportedLocation.lng, latitude, longitude)
                : Infinity;
              if (movedMeters >= LOCATION_REPORT_THRESHOLD_METERS) {
                lastReportedLocation = { lat: latitude, lng: longitude };
                onLocateRef.current({ lat: latitude, lng: longitude });
              }
            },
            () => {
              // Do not substitute Victoria (or any other city) for a denied
              // location. Retain a previously good GPS fix if one exists.
              if (!hasLocated) onLocateRef.current(null);
              startMap();
            },
            { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10_000 },
          )
        : null;

    if (geolocationWatchId === null) {
      onLocateRef.current(null);
      startMap();
    }

    // Enter finalizes a click-to-draw path (mirrors the dblclick handler
    // above); Escape cancels whatever tool is mid-stroke.
    const handleKeydown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && activeToolRef.current === "draw") {
        finalizeDraw(map);
      } else if (e.key === "Escape" && activeToolRef.current !== "none") {
        resetDrawState(map);
      }
    };
    window.addEventListener("keydown", handleKeydown);

    return () => {
      clearTimeout(locationWaitTimer);
      mapLoadedRef.current = false;
      placePopupRef.current?.remove();
      placePopupRef.current = null;
      if (geolocationWatchId !== null) navigator.geolocation.clearWatch(geolocationWatchId);
      resizeObserver.disconnect();
      window.removeEventListener("keydown", handleKeydown);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Nearby-status dots — clustered GeoJSON source (see map init's `load` handler).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    const source = map.getSource(STATUSES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData({
      type: "FeatureCollection",
      features: statuses.map((s) => ({
        type: "Feature" as const,
        properties: { id: s.id, name: s.name, mood: s.mood },
        geometry: { type: "Point" as const, coordinates: [s.lng, s.lat] },
      })),
    });
  }, [statuses]);

  // Place dots.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    const source = map.getSource(PLACES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    const signature = placeSourceSignature(places ?? []);
    if (signature === placeSourceSignatureRef.current) return;
    drawPlaces(map, places ?? []);
    if (source) placeSourceSignatureRef.current = signature;
    // A popup left open over a dot that just disappeared would be a lie.
    if ((places ?? []).length === 0) {
      placePopupRef.current?.remove();
      placePopupRef.current = null;
    }
  }, [places]);

  // A direct visual cue that the next map click selects the meeting place,
  // drops a new map pin (CM1's Add Pin tool), or does whatever the active
  // route-drawing tool does (CM2/CM3).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor =
      pickingMeetingPlace || pickingPin || activeTool !== "none" ? "crosshair" : "";
  }, [pickingMeetingPlace, pickingPin, activeTool]);

  // Switching tools (or turning them all off) drops whatever was mid-stroke
  // and toggles off MapLibre's own double-click-to-zoom while click-to-draw
  // is active, since a double-click there means "finish the path".
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    resetDrawState(map);
    if (activeTool === "draw") {
      map.doubleClickZoom.disable();
    } else {
      map.doubleClickZoom.enable();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool]);

  // Saved co-create routes — redraw whenever the caller's list changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    renderMapRoutes(map, mapRoutes ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRoutes]);

  // Itinerary path and its numbered stops (CM4). The line needs a loaded style
  // (drawTripPath waits for it); the badges are plain markers and don't.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    drawTripPath(map, tripStops ?? []);
    const markers = tripStopMarkers(tripStops ?? []);
    markers.forEach((marker) => marker.addTo(map));
    return () => markers.forEach((marker) => marker.remove());
  }, [tripStops]);

  // "View on map": go to the spot and name it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    hasFocusedRef.current = true;
    const center: [number, number] = [focus.lng, focus.lat];
    const zoom = Math.max(map.getZoom(), USER_ZOOM);
    // From far out, jump: flying in would download (and pay for) the tiles of
    // every zoom level on the way.
    if (map.getZoom() < 12) map.jumpTo({ center, zoom });
    else map.easeTo({ center, zoom, duration: 600 });

    const name = document.createElement("p");
    name.className = "max-w-48 text-sm font-semibold text-neutral-800";
    name.textContent = focus.name;
    // A ring marks the exact spot, since a vote option has no pin of its own.
    // Hollow and click-through, so a pin inside it still shows and works.
    const ring = document.createElement("div");
    ring.className = "h-11 w-11 rounded-full border-2 border-neutral-800";
    ring.style.pointerEvents = "none";
    const ringMarker = new maplibregl.Marker({ element: ring }).setLngLat(center).addTo(map);
    // Below the spot, clear of a trip stop's badge above it.
    const popup = new maplibregl.Popup({ anchor: "top", offset: 24, closeButton: false })
      .setLngLat(center)
      .setDOMContent(name)
      .addTo(map);
    popup.on("close", () => ringMarker.remove());
    return () => {
      popup.remove();
    };
  }, [focus]);

  // Notion pins, colored by type.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    notionMarkersRef.current.forEach((m) => m.remove());
    notionMarkersRef.current = notions.map((n) => {
      const el = document.createElement("div");
      el.className = "flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-xs shadow cursor-pointer";
      el.style.backgroundColor = NOTION_COLOR[n.type];
      el.title = n.title;
      el.addEventListener("click", () => onNotionClick?.(n.id));
      return new maplibregl.Marker({ element: el }).setLngLat([n.lng, n.lat]).addTo(map);
    });
  }, [notions, onNotionClick]);

  // Collaborative map pins (collabmap.md CM1), colored by kind, each carrying
  // its ENTER/EXIT halo (CM5) and opening the point menu when clicked.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    mapPinMarkersRef.current.forEach((m) => m.remove());
    mapPinMarkersRef.current = (mapPins ?? []).map((pin) => {
      const dot = document.createElement("div");
      dot.className = "h-5 w-5 rounded-full border-2 border-white shadow cursor-pointer";
      dot.style.backgroundColor = MAP_PIN_COLOR[pin.kind];
      dot.title = pin.label ? `${pin.label} (${pin.kind})` : pin.kind;
      const el = pointMarkerElement(dot, enterRef === pin.id, exitRef === pin.id, 20);
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        openPointMenu(map, [pin.lng, pin.lat], pin.id, pin.kind);
      });
      return new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(map);
    });
  }, [mapPins, enterRef, exitRef]);

  // The Notion's base marker (CM5): a distinct larger dot at the meeting point,
  // draggable for the owner (moves the Notion) and clickable for the ENTER/EXIT
  // menu. Its halo shows when the base itself is the ENTER and/or EXIT point.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    baseMarkerRef.current?.remove();
    baseMarkerRef.current = null;
    if (!notionBase) return;

    const dot = document.createElement("div");
    dot.className = "h-7 w-7 rounded-full border-[3px] border-white shadow-lg cursor-pointer";
    dot.style.backgroundColor = notionBase.color;
    dot.title = notionBase.label ?? "Meeting point";
    const el = pointMarkerElement(
      dot,
      enterRef === undefined || enterRef === "base",
      exitRef === undefined || exitRef === "base",
      28,
    );

    // A drag (owner only) ends by handing the new spot to the caller; a plain
    // click opens the menu. A click always trails the mouseup that ends a drag,
    // so the menu is suppressed for a moment after any dragend rather than
    // relying on a flag that could stick if that click never arrives.
    let lastDragEnd = 0;
    const marker = new maplibregl.Marker({ element: el, draggable: isOwner === true })
      .setLngLat([notionBase.lng, notionBase.lat])
      .addTo(map);
    marker.on("dragend", () => {
      lastDragEnd = Date.now();
      const pos = marker.getLngLat();
      onMoveBaseRef.current?.({ lat: pos.lat, lng: pos.lng });
    });
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      if (Date.now() - lastDragEnd < 250) return;
      openPointMenu(map, [marker.getLngLat().lng, marker.getLngLat().lat], "base", "base");
    });
    baseMarkerRef.current = marker;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notionBase?.lat, notionBase?.lng, notionBase?.color, notionBase?.label, enterRef, exitRef, isOwner]);

  // Frame a set of points on request (CM6): the discovery map fits a tapped
  // Notion's plan into view. A single point just eases to it; two or more get a
  // padded fitBounds so the whole plan — base, pins, routes — is on screen.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitBounds || fitBounds.length === 0) return;
    if (fitBounds.length === 1) {
      map.easeTo({ center: fitBounds[0], zoom: Math.max(map.getZoom(), 15) });
      return;
    }
    const bounds = fitBounds.reduce(
      (acc, coord) => acc.extend(coord),
      new maplibregl.LngLatBounds(fitBounds[0], fitBounds[0]),
    );
    map.fitBounds(bounds, { padding: 80, maxZoom: 16, duration: 600 });
  }, [fitBounds]);

  // Radius-selector circle — redraw whenever the caller changes `radiusMeters`.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    renderRadiusCircle(map, youLocationRef.current, radiusMeters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radiusMeters]);

  // Route/ETA line — redraw whenever real pedestrian directions arrive.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    renderRoute(map, walkingRoute ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walkingRoute]);

  // Check-in geofence ring — redraw whenever the caller changes it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    renderGeofence(map, checkInGeofence ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkInGeofence?.lat, checkInGeofence?.lng, checkInGeofence?.radiusMeters]);

  return <div ref={containerRef} className="h-full w-full" />;
}
