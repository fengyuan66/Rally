"use client";

import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PLACE_CATEGORY_COLORS, PLACE_FALLBACK_COLOR, categoryById } from "@/lib/places";

// A neutral initial view while the browser asks for location permission. This
// is deliberately not a city-specific fallback: an approximate map view must
// never be presented as the user's location.
export const INITIAL_MAP_CENTER = { lat: 20, lng: 0 };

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

// A real-world venue from the OpenStreetMap cache (convex/places.ts).
export interface PlacePin {
  id: string;
  lat: number;
  lng: number;
  name: string;
  category: string;
  address?: string;
  openingHours?: string;
  website?: string;
  distanceMeters: number;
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
const PLACES_LABEL_LAYER_ID = "place-labels";
const GEOFENCE_SOURCE_ID = "checkin-geofence";
const GEOFENCE_FILL_LAYER_ID = "checkin-geofence-fill";
const GEOFENCE_OUTLINE_LAYER_ID = "checkin-geofence-outline";
const ROUTE_SOURCE_ID = "route-line";
const ROUTE_LAYER_ID = "route-line-layer";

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

function placesGeoJson(places: PlacePin[]) {
  return {
    type: "FeatureCollection" as const,
    features: places.map((p) => ({
      type: "Feature" as const,
      properties: {
        id: p.id,
        name: p.name,
        category: p.category,
        address: p.address ?? "",
        openingHours: p.openingHours ?? "",
        website: p.website ?? "",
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
    .map((p) => [p.id, p.lat, p.lng, p.name, p.category, p.address ?? "", p.openingHours ?? "", p.website ?? ""].join("\u001f"))
    .sort()
    .join("\u001e");
}

// OSM names, addresses and URLs are third-party strings: build the popup with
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

  for (const [key, className] of [
    ["address", "mt-1 text-xs text-neutral-600"],
    ["openingHours", "mt-1 text-xs text-neutral-500"],
  ] as const) {
    const value = str(key);
    if (!value) continue;
    const line = document.createElement("p");
    line.className = className;
    line.textContent = value;
    wrapper.append(line);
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
  credit.textContent = "© OpenStreetMap contributors";
  wrapper.append(credit);

  return wrapper;
}

interface RallyMapProps {
  statuses: StatusPin[];
  notions: NotionPin[];
  /** Real venues from the OSM cache, drawn as a dot layer under the pins. */
  places?: PlacePin[];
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
}

export default function RallyMap({
  statuses,
  notions,
  places,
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

  // Renders the radius circle (and its drag handle) around `center` at `meters`.
  // Called on init, on you-marker moves, and whenever radiusMeters changes.
  const renderRadiusCircle = (map: maplibregl.Map, center: { lat: number; lng: number } | null, meters: number | undefined) => {
    // A ResizeObserver and geolocation can both fire before MapLibre has
    // installed the style sources. In that interval getSource throws instead
    // of returning undefined, so wait for the style-load handler below.
    if (!map.isStyleLoaded()) return;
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
    if (!map.isStyleLoaded()) return;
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
    if (!map.isStyleLoaded()) return;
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
      style,
      center: [INITIAL_MAP_CENTER.lng, INITIAL_MAP_CENTER.lat],
      zoom: 2,
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mapRef.current = map;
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
      // The keyless fallback style ships no `glyphs`, and a text layer without
      // them is a style error — dots only in that case.
      if (map.getStyle().glyphs) {
        map.addLayer({
          id: PLACES_LABEL_LAYER_ID,
          type: "symbol",
          source: PLACES_SOURCE_ID,
          // Names only once the map is zoomed in enough for them not to pile up.
          minzoom: 15,
          layout: {
            "text-field": ["get", "name"],
            "text-size": 11,
            "text-offset": [0, 1.1],
            "text-anchor": "top",
            "text-optional": true,
            "text-allow-overlap": false,
          },
          paint: { "text-color": "#404040", "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
        });
      }

      map.on("click", PLACES_DOT_LAYER_ID, (e) => {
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
          .setDOMContent(placePopupElement(feature.properties ?? {}))
          .addTo(map);
      });
      map.on("mouseenter", PLACES_DOT_LAYER_ID, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", PLACES_DOT_LAYER_ID, () => (map.getCanvas().style.cursor = ""));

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
          "circle-color": "#6b7280",
          "circle-opacity": 0.85,
          "circle-radius": 6,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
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
      map.on("mouseenter", UNCLUSTERED_LAYER_ID, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", UNCLUSTERED_LAYER_ID, () => (map.getCanvas().style.cursor = ""));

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
        paint: { "line-color": "#2563eb", "line-width": 3, "line-dasharray": [1, 1.5] },
      });

      mapLoadedRef.current = true;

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
      const placesSource = map.getSource(PLACES_SOURCE_ID) as maplibregl.GeoJSONSource;
      placesSource.setData(placesGeoJson(placesRef.current ?? []));
      placeSourceSignatureRef.current = placeSourceSignature(placesRef.current ?? []);
      renderRadiusCircle(map, youLocationRef.current, radiusMetersRef.current);
      renderRoute(map, walkingRouteRef.current);
      renderGeofence(map, checkInGeofenceRef.current);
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
                map.easeTo({ center: [longitude, latitude], zoom: 15 });
                hasLocated = true;
              }
              placeYouMarker(latitude, longitude);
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
            },
            { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10_000 },
          )
        : null;

    if (geolocationWatchId === null) onLocateRef.current(null);

    return () => {
      mapLoadedRef.current = false;
      placePopupRef.current?.remove();
      placePopupRef.current = null;
      if (geolocationWatchId !== null) navigator.geolocation.clearWatch(geolocationWatchId);
      resizeObserver.disconnect();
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

  // Place dots — the OSM venue layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    const source = map.getSource(PLACES_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    const signature = placeSourceSignature(places ?? []);
    if (signature === placeSourceSignatureRef.current) return;
    source?.setData(placesGeoJson(places ?? []));
    if (source) placeSourceSignatureRef.current = signature;
    // A popup left open over a dot that just disappeared would be a lie.
    if ((places ?? []).length === 0) {
      placePopupRef.current?.remove();
      placePopupRef.current = null;
    }
  }, [places]);

  // A direct visual cue that the next map click selects the meeting place
  // (or, for the toolbar's Add Pin tool, drops a new map pin).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickingMeetingPlace || pickingPin ? "crosshair" : "";
  }, [pickingMeetingPlace, pickingPin]);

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

  // Collaborative map pins (collabmap.md CM1), colored by kind.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    mapPinMarkersRef.current.forEach((m) => m.remove());
    mapPinMarkersRef.current = (mapPins ?? []).map((pin) => {
      const el = document.createElement("div");
      el.className = "h-5 w-5 rounded-full border-2 border-white shadow";
      el.style.backgroundColor = MAP_PIN_COLOR[pin.kind];
      el.title = pin.label ? `${pin.label} (${pin.kind})` : pin.kind;
      return new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(map);
    });
  }, [mapPins]);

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
