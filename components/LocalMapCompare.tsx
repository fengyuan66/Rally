"use client";

// localmap-rendersaver experiment (DOCUMENTATION/brainstorming_feature_lists.md):
// today's MapTiler map on the left, the Rally-styled map drawn from our own
// Victoria file on the right. The two cameras move together, and both show
// Rally's real place dots, so the comparison is the one users would see.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import maplibregl from "maplibre-gl";
import { Protocol } from "pmtiles";
import "maplibre-gl/dist/maplibre-gl.css";
import { api } from "@/convex/_generated/api";
import { PLACE_CATEGORY_COLORS, PLACE_FALLBACK_COLOR } from "@/lib/places";
import { type TileRange, tileRangeForView } from "@/lib/placeTiles";
import { rallyStyle } from "@/lib/localmap/rallyStyle";

const VICTORIA: [number, number] = [-123.3656, 48.4284];
const LOCAL_FILE = "/localmap/victoria.pmtiles";

const DOT_COLOR = [
  "match",
  ["get", "category"],
  ...Object.entries(PLACE_CATEGORY_COLORS).flat(),
  PLACE_FALLBACK_COLOR,
] as unknown as maplibregl.ExpressionSpecification;

type Dots = { type: "FeatureCollection"; features: GeoJSON.Feature<GeoJSON.Point>[] };

function addDots(map: maplibregl.Map, dots: Dots) {
  map.addSource("rally-places", { type: "geojson", data: dots });
  map.addLayer({
    id: "rally-place-dots",
    type: "circle",
    source: "rally-places",
    paint: {
      "circle-color": DOT_COLOR,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 14, 4, 17, 7],
      "circle-opacity": 0.9,
      "circle-stroke-width": 1,
      "circle-stroke-color": "#ffffff",
    },
  });
}

export default function LocalMapCompare() {
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const mapsRef = useRef<maplibregl.Map[]>([]);
  // The latest dots, for a map that finishes loading after they arrived.
  const dotsRef = useRef<Dots>({ type: "FeatureCollection", features: [] });
  const [range, setRange] = useState<TileRange | null>(null);
  const [showDots, setShowDots] = useState(true);
  const [showMapPlaces, setShowMapPlaces] = useState(false);
  const missingKey = !process.env.NEXT_PUBLIC_MAPTILER_KEY;

  useEffect(() => {
    if (!leftRef.current || !rightRef.current) return;
    const protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);

    const view = { center: VICTORIA, zoom: 14 };
    const left = new maplibregl.Map({
      container: leftRef.current,
      style: `https://api.maptiler.com/maps/streets-v2/style.json?key=${process.env.NEXT_PUBLIC_MAPTILER_KEY}`,
      ...view,
    });
    const right = new maplibregl.Map({
      container: rightRef.current,
      style: rallyStyle(`${window.location.origin}${LOCAL_FILE}`, { mapPlaces: true }),
      ...view,
    });
    mapsRef.current = [left, right];

    // Moving either map moves the other; `syncing` stops the echo.
    let syncing = false;
    const follow = (from: maplibregl.Map, to: maplibregl.Map) => () => {
      if (syncing) return;
      syncing = true;
      to.jumpTo({ center: from.getCenter(), zoom: from.getZoom(), bearing: from.getBearing(), pitch: from.getPitch() });
      syncing = false;
    };
    left.on("move", follow(left, right));
    right.on("move", follow(right, left));

    const report = () => {
      const b = right.getBounds();
      const next = tileRangeForView({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() });
      setRange((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    right.on("moveend", report);
    right.on("style.load", report);

    for (const map of [left, right]) {
      map.addControl(new maplibregl.NavigationControl(), "top-right");
      // "style.load", not "load": the full first draw can lag far behind in a
      // background tab, and the dots should not wait for it.
      map.on("style.load", () => addDots(map, dotsRef.current));
    }
    right.on("style.load", () => right.setLayoutProperty("pois", "visibility", "none"));
    return () => {
      left.remove();
      right.remove();
      maplibregl.removeProtocol("pmtiles");
    };
  }, []);

  const places = useQuery(api.places.inView, range ?? "skip");
  useEffect(() => {
    const dots: Dots = {
      type: "FeatureCollection",
      features: showDots
        ? (places ?? []).map((p) => ({
            type: "Feature",
            properties: { category: p.category },
            geometry: { type: "Point", coordinates: [p.lng, p.lat] },
          }))
        : [],
    };
    dotsRef.current = dots;
    for (const map of mapsRef.current) {
      (map.getSource("rally-places") as maplibregl.GeoJSONSource | undefined)?.setData(dots);
    }
  }, [places, showDots]);

  // The map's own place icons, which are OpenStreetMap's, not Rally's.
  useEffect(() => {
    const right = mapsRef.current[1];
    if (right?.getLayer("pois")) right.setLayoutProperty("pois", "visibility", showMapPlaces ? "visible" : "none");
  }, [showMapPlaces]);

  return (
    <main className="flex h-dvh w-full flex-col bg-neutral-100">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-neutral-200 bg-white px-4 py-2 text-sm">
        <p className="font-semibold">Map look test: Victoria</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={showDots} onChange={(e) => setShowDots(e.target.checked)} />
          Rally place dots
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={showMapPlaces} onChange={(e) => setShowMapPlaces(e.target.checked)} />
          Map&apos;s own place icons (right)
        </label>
        <p className="text-neutral-500">Left: today&apos;s map, billed per tile. Right: our own Victoria file, free to draw.</p>
        {missingKey && <p className="text-red-700">NEXT_PUBLIC_MAPTILER_KEY is not set.</p>}
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-2 gap-px bg-neutral-300 md:grid-cols-2 md:grid-rows-1">
        <section className="relative min-h-0">
          <div ref={leftRef} className="h-full w-full" />
          <p className="pointer-events-none absolute left-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold shadow">
            Today: MapTiler Streets
          </p>
        </section>
        <section className="relative min-h-0">
          <div ref={rightRef} className="h-full w-full" />
          <p className="pointer-events-none absolute left-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold shadow">
            Test: our own file, styled like MapTiler
          </p>
        </section>
      </div>
    </main>
  );
}
