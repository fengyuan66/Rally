/**
 * Latitude band that contains every point within `radiusMeters`, for an index
 * range scan. Slightly generous; callers still filter by true distance.
 */
export function latBand(lat: number, radiusMeters: number) {
  const pad = radiusMeters / 111_000;
  return { min: lat - pad, max: lat + pad };
}

export function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** The size of one area, in degrees of latitude: about 550 m. */
const AREA_DEG = 0.005;
/** Farther than this from the middle of its area, nothing can be. */
export const AREA_REACH_METERS = 400;

/**
 * The middle of the area a position is in: a square of about 550 m. This is all
 * anyone else is ever given of where a person is.
 *
 * It is a fixed grid, not random noise, so asking again and again always gives
 * the same answer and the real position cannot be averaged out. For the same
 * reason, compare distances with this and never with the real position: someone
 * could otherwise find it by changing how far they look.
 */
export function roughArea(lat: number, lng: number): { lat: number; lng: number } {
  const middle = (value: number, step: number) => (Math.floor(value / step) + 0.5) * step;
  const areaLat = middle(lat, AREA_DEG);
  // Degrees of longitude shrink away from the equator. Taking the width from the
  // row's own middle keeps it the same for everyone in that row.
  const lngStep = AREA_DEG / Math.max(0.1, Math.cos((areaLat * Math.PI) / 180));
  return { lat: areaLat, lng: middle(lng, lngStep) };
}

/** A position a person could really be at, as sent by a browser. */
export function isPosition(lat: number, lng: number): boolean {
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
