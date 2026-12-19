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
