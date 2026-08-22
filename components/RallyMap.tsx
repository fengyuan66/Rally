"use client";

import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

// Northwestern / downtown Evanston — used when geolocation is denied or
// unavailable, so the map always has something to show. Keep in sync with
// convex/venues.ts.
export const FALLBACK_CENTER = { lat: 42.0565, lng: -87.6753 };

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

const NOTION_COLOR: Record<NotionPin["type"], string> = {
  public: "#16a34a",
  private: "#7c3aed",
  business: "#ea580c",
};

interface RallyMapProps {
  statuses: StatusPin[];
  notions: NotionPin[];
  onLocate: (lat: number, lng: number) => void;
  onNotionClick?: (id: string) => void;
}

export default function RallyMap({ statuses, notions, onLocate, onNotionClick }: RallyMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const youMarkerRef = useRef<maplibregl.Marker | null>(null);
  const statusMarkersRef = useRef<maplibregl.Marker[]>([]);
  const notionMarkersRef = useRef<maplibregl.Marker[]>([]);
  const onLocateRef = useRef(onLocate);
  onLocateRef.current = onLocate;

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
      center: [FALLBACK_CENTER.lng, FALLBACK_CENTER.lat],
      zoom: 15,
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mapRef.current = map;

    // Draggable, so a click-drag (or a map click, wired below) can override
    // an inaccurate or IP-based geolocation fix for testing — see plan.md M1
    // verification. Real device GPS still drives the initial placement.
    const placeYouMarker = (lat: number, lng: number) => {
      if (youMarkerRef.current) {
        youMarkerRef.current.setLngLat([lng, lat]);
        return;
      }
      const el = document.createElement("div");
      el.className = "h-4 w-4 rounded-full border-2 border-white bg-blue-600 shadow cursor-grab";
      const marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([lng, lat]).addTo(map);
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLngLat();
        onLocateRef.current(lat, lng);
      });
      youMarkerRef.current = marker;
    };

    map.on("click", (e) => {
      placeYouMarker(e.lngLat.lat, e.lngLat.lng);
      onLocateRef.current(e.lngLat.lat, e.lngLat.lng);
    });

    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          map.setCenter([longitude, latitude]);
          placeYouMarker(latitude, longitude);
          onLocateRef.current(latitude, longitude);
        },
        () => {
          placeYouMarker(FALLBACK_CENTER.lat, FALLBACK_CENTER.lng);
          onLocateRef.current(FALLBACK_CENTER.lat, FALLBACK_CENTER.lng);
        },
        { enableHighAccuracy: true, timeout: 5000 },
      );
    } else {
      placeYouMarker(FALLBACK_CENTER.lat, FALLBACK_CENTER.lng);
      onLocateRef.current(FALLBACK_CENTER.lat, FALLBACK_CENTER.lng);
    }

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Nearby-status dots. Plain markers for now — see plan.md M2 for the
  // clustered layer upgrade.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    statusMarkersRef.current.forEach((m) => m.remove());
    statusMarkersRef.current = statuses.map((s) => {
      const el = document.createElement("div");
      el.className = "h-3 w-3 rounded-full bg-neutral-500/80 border border-white";
      el.title = `${s.name} (${s.mood})`;
      return new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(map);
    });
  }, [statuses]);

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

  return <div ref={containerRef} className="h-full w-full" />;
}
