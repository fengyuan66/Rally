import type maplibregl from "maplibre-gl";
import { categoryById } from "./places";

// Rally's place markers on the map (the place-icon pack in public/place-icons).
// Each place is drawn with its own icon, so every icon on the map is a place
// you can tap. The basemap's own place icons are hidden for that reason
// (DOCUMENTATION/places-data.md, "Our places against the map's own places").

// Drawn at twice their size so they stay sharp on phone screens.
const PIXEL_RATIO = 2;

const imageId = (icon: string) => `place-icon-${icon}`;

// Icons fetched so far, for every map on the page. Only the ones the places in
// view need are fetched, so a city of cafes never downloads the tennis icon.
const loaded = new Map<string, ImageData>();
const loading = new Map<string, Promise<void>>();

async function rasterize(url: string): Promise<ImageData> {
  const img = new Image();
  img.src = url;
  await img.decode();
  // The SVG's own width/height (markers differ: 28, 32 or 37 px).
  const w = Math.round(img.naturalWidth * PIXEL_RATIO);
  const h = Math.round(img.naturalHeight * PIXEL_RATIO);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas");
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/**
 * The map image to draw for a place, or "" for none yet: its own icon, else its
 * category's, as far as they have loaded. A place without one keeps its dot.
 */
export function placeIconImage(place: { icon?: string; category: string }): string {
  if (place.icon && loaded.has(place.icon)) return imageId(place.icon);
  const fallback = categoryById(place.category)?.icon;
  return fallback && loaded.has(fallback) ? imageId(fallback) : "";
}

/**
 * Fetches the icons these places need that are not loaded yet. Resolves true
 * when any new one arrived, so the caller knows to draw the places again.
 */
export async function loadPlaceIcons(places: { icon?: string; category: string }[]): Promise<boolean> {
  const wanted = new Set<string>();
  for (const place of places) {
    if (place.icon) wanted.add(place.icon);
    const fallback = categoryById(place.category)?.icon;
    if (fallback) wanted.add(fallback);
  }
  const missing = [...wanted].filter((icon) => !loaded.has(icon));
  if (missing.length === 0) return false;
  await Promise.all(
    missing.map((icon) => {
      let promise = loading.get(icon);
      if (!promise) {
        promise = rasterize(`/place-icons/day/${icon}.svg`).then(
          (data) => void loaded.set(icon, data),
          () => undefined, // Not in the pack: that place uses its category's icon or dot.
        );
        loading.set(icon, promise);
      }
      return promise;
    }),
  );
  return missing.some((icon) => loaded.has(icon));
}

/** Hands every loaded icon to this map. Call before drawing places on it. */
export function addPlaceIcons(map: maplibregl.Map) {
  for (const [icon, data] of loaded) {
    if (!map.hasImage(imageId(icon))) map.addImage(imageId(icon), data, { pixelRatio: PIXEL_RATIO });
  }
}

// Hides the basemap's own shop, restaurant and landmark icons: they come from
// a different list than ours, so some could not be tapped and some of ours
// would sit beside a second, slightly different icon.
export function hideBasemapPlaceIcons(map: maplibregl.Map) {
  for (const layer of map.getStyle().layers ?? []) {
    if ("source-layer" in layer && layer["source-layer"] === "poi") {
      map.setLayoutProperty(layer.id, "visibility", "none");
    }
  }
}
