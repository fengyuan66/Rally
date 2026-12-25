"use client";

import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Supervision } from "@/components/SupervisionView";

export interface Person {
  name: string;
  lat: number;
  lng: number;
  /** Too old to say they are still there. */
  old: boolean;
  /** Such as "4 min ago". */
  age: string;
}

function dot(className: string, title: string, text = ""): HTMLElement {
  const el = document.createElement("div");
  el.className = `flex items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow ${className}`;
  el.title = title;
  el.textContent = text;
  return el;
}

/**
 * The plan on a small map, plus the supervised person while they share where they
 * are. Not RallyMap: that one asks for, and centres on, the viewer's own location.
 */
export default function SupervisionMap(props: {
  plan: NonNullable<Supervision["plan"]>;
  person: Person | null;
}) {
  const { plan, person } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const key = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: key
        ? `https://api.maptiler.com/maps/streets-v2/style.json?key=${key}`
        : {
            version: 8,
            sources: {},
            layers: [{ id: "background", type: "background", paint: { "background-color": "#e5e7eb" } }],
          },
      bounds: plan.stops.reduce(
        (box, { lat, lng }) => (lat === null || lng === null ? box : box.extend([lng, lat])),
        new maplibregl.LngLatBounds([plan.lng, plan.lat], [plan.lng, plan.lat]),
      ),
      fitBoundsOptions: { padding: 48, maxZoom: 15 },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // The plan only decides where the map opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const places = JSON.stringify([
    { lat: plan.lat, lng: plan.lng, name: plan.placeName, text: "" },
    ...plan.stops.map(({ lat, lng, label }, i) => ({ lat, lng, name: label, text: String(i + 1) })),
  ]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const spots = JSON.parse(places) as { lat: number | null; lng: number | null; name: string; text: string }[];
    const markers = spots.flatMap(({ lat, lng, name, text }) =>
      lat === null || lng === null
        ? []
        : [
            new maplibregl.Marker({ element: dot("h-6 w-6 bg-violet-600", name, text) })
              .setLngLat([lng, lat])
              .addTo(map),
          ],
    );
    return () => markers.forEach((marker) => marker.remove());
  }, [places]);

  const lat = person?.lat;
  const lng = person?.lng;
  const label = person && `${person.name}, ${person.age}`;
  const old = person?.old;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || lat === undefined || lng === undefined || !label) return;
    const el = document.createElement("div");
    el.className = "flex flex-col items-center gap-0.5";
    el.append(dot(`h-5 w-5 ${old ? "bg-neutral-400" : "bg-blue-600"}`, label));
    const tag = document.createElement("span");
    tag.className = "whitespace-nowrap rounded bg-white/90 px-1 text-xs font-semibold shadow";
    tag.textContent = label;
    el.append(tag);
    const marker = new maplibregl.Marker({ element: el, anchor: "top", offset: [0, -10] })
      .setLngLat([lng, lat])
      .addTo(map);
    return () => {
      marker.remove();
    };
  }, [lat, lng, label, old]);

  // Bring them into view when they first appear or walk off the edge.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || lat === undefined || lng === undefined) return;
    if (!map.getBounds().contains([lng, lat])) map.jumpTo({ center: [lng, lat] });
  }, [lat, lng]);

  return <div ref={containerRef} className="h-64 w-full overflow-hidden rounded-xl" />;
}
