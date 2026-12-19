"use client";

import { useEffect, useMemo, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import {
  DEFAULT_PLACE_DISPLAY_RADIUS_METERS,
  PLACE_TILE_RADIUS_METERS,
  categoryById,
} from "@/lib/places";

export interface PickedPlace {
  placeId: Id<"places"> | null;
  name: string;
  lat: number;
  lng: number;
  address?: string;
  distanceMeters: number;
}

interface PlacePickerProps {
  location: { lat: number; lng: number } | null;
  value: PickedPlace | null;
  onChange: (place: PickedPlace | null) => void;
  /**
   * The map's own picker (see RallyMap's `pickingMeetingPlace`). Searching by
   * name and clicking the map are two routes to the same choice, so the toggle
   * for the second one lives here, next to the first.
   */
  picking?: boolean;
  onTogglePicker?: () => void;
}

const NEARBY_LIMIT = 100;
const MAX_MATCHES = 12;
const SEARCH_DELAY_MS = 250;

function formatDistance(meters: number): string {
  return meters < 1_000 ? `${meters} m` : `${(meters / 1_000).toFixed(1)} km`;
}

/**
 * Picks the real-world meeting place for a hand-made Notion, from the same
 * `places` rows the map draws, so the RALLY flow and the map agree on what a
 * place is. `places.ensureNearby` only fetches outside the imported regions.
 *
 * Typing filters the nearby rows at once, then adds city-wide name matches from
 * the search index when typing pauses.
 */
export function PlacePicker({
  location,
  value,
  onChange,
  picking = false,
  onTogglePicker,
}: PlacePickerProps) {
  const [search, setSearch] = useState("");
  const ensureNearby = useAction(api.places.ensureNearby);

  // One top-up per location, matching how the map primes its own tiles.
  useEffect(() => {
    if (!location) return;
    let cancelled = false;
    void (async () => {
      try {
        await ensureNearby({
          lat: location.lat,
          lng: location.lng,
          radiusMeters: PLACE_TILE_RADIUS_METERS,
        });
      } catch (error) {
        if (!cancelled) console.warn("Could not refresh nearby places:", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [location, ensureNearby]);

  const places = useQuery(
    api.places.nearby,
    location
      ? {
          lat: location.lat,
          lng: location.lng,
          radiusMeters: DEFAULT_PLACE_DISPLAY_RADIUS_METERS,
          limit: NEARBY_LIMIT,
        }
      : "skip",
  );

  const [searchText, setSearchText] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchText(search.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search]);
  const found = useQuery(
    api.places.search,
    location && searchText.length >= 2 ? { text: searchText, lat: location.lat, lng: location.lng } : "skip",
  );
  const searching = search.trim().length >= 2 && (found === undefined || searchText !== search.trim());

  const matches = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = places ?? [];
    const filtered = needle
      ? rows.filter(
          (p) =>
            p.name.toLowerCase().includes(needle) ||
            (categoryById(p.category)?.label ?? "").includes(needle),
        )
      : rows;
    const shown = new Set(filtered.map((p) => p._id));
    const farther = needle ? (found ?? []).filter((p) => !shown.has(p._id)) : [];
    // Leave room for the city-wide matches when nearby ones could fill the list.
    const nearbySlots = MAX_MATCHES - Math.min(farther.length, MAX_MATCHES / 2);
    return [...filtered.slice(0, nearbySlots), ...farther].slice(0, MAX_MATCHES);
  }, [places, search, found]);

  const mapPickButton = onTogglePicker ? (
    <button
      type="button"
      onClick={onTogglePicker}
      className={`rounded-lg border px-2 py-1 text-xs font-semibold ${
        picking
          ? "border-violet-600 bg-violet-50 text-violet-700"
          : "border-neutral-300 text-neutral-700"
      }`}
    >
      {picking ? "Cancel picker" : "Pick on map"}
    </button>
  ) : null;

  if (value) {
    return (
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
            Meeting place
          </p>
          {mapPickButton}
        </div>
        <p className="mt-0.5 font-semibold">{value.name}</p>
        {value.address && <p className="text-xs text-neutral-600">{value.address}</p>}
        <p className="text-xs text-neutral-500">{formatDistance(value.distanceMeters)} away</p>
        <button
          onClick={() => onChange(null)}
          className="mt-2 text-xs font-semibold text-blue-700 underline"
        >
          Pick a different place
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="place-search" className="text-sm font-medium">
          Where are you meeting?
        </label>
        {mapPickButton}
      </div>
      <input
        id="place-search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search real places"
        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
      />

      {picking && (
        <p className="mt-1 text-xs font-medium text-violet-700">
          Click a place dot, or any point on the map.
        </p>
      )}

      <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
        {!location && <p className="text-xs text-neutral-500">Waiting for your location…</p>}
        {location && places === undefined && (
          <p className="text-xs text-neutral-500">Loading places near you…</p>
        )}
        {location && places !== undefined && matches.length === 0 && searching && (
          <p className="text-xs text-neutral-500">Searching…</p>
        )}
        {location && places !== undefined && matches.length === 0 && !searching && (
          <p className="text-xs text-neutral-500">
            No place matches that. Skip this and the Notion meets at your map pin.
          </p>
        )}
        {matches.map((place) => {
          const category = categoryById(place.category);
          return (
            <button
              key={place._id}
              onClick={() =>
                onChange({
                  placeId: place._id,
                  name: place.name,
                  lat: place.lat,
                  lng: place.lng,
                  address: place.address,
                  distanceMeters: place.distanceMeters,
                })
              }
              className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-neutral-100"
            >
              <span>{category?.emoji ?? "📍"}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{place.name}</span>
              <span className="shrink-0 text-xs text-neutral-500">
                {formatDistance(place.distanceMeters)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
