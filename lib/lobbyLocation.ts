import { clampSearchRadius, DEFAULT_SEARCH_RADIUS_METERS } from "@/lib/searchRadius";

// The Lobby has no map of its own, so the home screen hands over where you are
// and how far you search. It stays in this browser tab, and never in the address
// bar: a link is easily shared.

const KEY = "rally:lobby-location";

export type LobbyLocation = { lat: number; lng: number; radiusMeters: number };

export function saveLobbyLocation(location: LobbyLocation) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(location));
  } catch {
    // Private browsing may refuse. The Lobby then asks for the location itself.
  }
}

export function loadLobbyLocation(): LobbyLocation | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (typeof saved?.lat !== "number" || typeof saved?.lng !== "number") return null;
    const radiusMeters = clampSearchRadius(Number(saved.radiusMeters) || DEFAULT_SEARCH_RADIUS_METERS);
    return { lat: saved.lat, lng: saved.lng, radiusMeters };
  } catch {
    return null;
  }
}
