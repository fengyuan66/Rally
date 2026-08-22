export const MIN_SEARCH_RADIUS_METERS = 500;
export const MAX_SEARCH_RADIUS_METERS = 20_000;
export const SEARCH_RADIUS_STEP_METERS = 250;
export const DEFAULT_SEARCH_RADIUS_METERS = 3_000;

export function clampSearchRadius(meters: number): number {
  const rounded = Math.round(meters / SEARCH_RADIUS_STEP_METERS) * SEARCH_RADIUS_STEP_METERS;
  return Math.min(MAX_SEARCH_RADIUS_METERS, Math.max(MIN_SEARCH_RADIUS_METERS, rounded));
}

export function formatSearchRadius(meters: number): string {
  if (meters < 1_000) return `${meters} m`;
  return `${Number((meters / 1_000).toFixed(2))} km`;
}
