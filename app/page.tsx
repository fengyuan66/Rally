"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { useCurrentUser } from "@/lib/currentUser";
import { DownForSomething } from "@/components/DownForSomething";
import { DiscoverPanel } from "@/components/DiscoverPanel";
import { ProfileEditor } from "@/components/ProfileEditor";
import { NotionCard } from "@/components/NotionCard";
import { CreateNotion } from "@/components/CreateNotion";
import { JoinByName } from "@/components/JoinByName";
import { Id } from "@/convex/_generated/dataModel";
import type { MeetingPlacePick, NotionPin, PlacePin, StatusPin } from "@/components/RallyMap";
import {
  DEFAULT_PLACE_DISPLAY_RADIUS_METERS,
  MAX_PLACE_DISPLAY_RADIUS_METERS,
  PLACE_TILE_RADIUS_METERS,
  placeFetchCellKey,
  placePrefetchTileCenters,
} from "@/lib/places";
import {
  clampSearchRadius,
  DEFAULT_SEARCH_RADIUS_METERS,
  formatSearchRadius,
  MAX_SEARCH_RADIUS_METERS,
  MIN_SEARCH_RADIUS_METERS,
  SEARCH_RADIUS_STEP_METERS,
} from "@/lib/searchRadius";

// MapLibre touches `window` at import time, so it can't run on the server.
const RallyMap = dynamic(() => import("@/components/RallyMap"), { ssr: false });

export default function Home() {
  const router = useRouter();
  const { userId } = useCurrentUser();
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [searchRadiusMeters, setSearchRadiusMeters] = useState(DEFAULT_SEARCH_RADIUS_METERS);
  const [mode, setMode] = useState<"down" | "discover" | "create">("down");
  const [showProfile, setShowProfile] = useState(false);
  const [showPlaces, setShowPlaces] = useState(true);
  const [meetingPlace, setMeetingPlace] = useState<MeetingPlacePick | null>(null);
  const [pickingMeetingPlace, setPickingMeetingPlace] = useState(false);
  const [selectedNotionId, setSelectedNotionId] = useState<Id<"notions"> | null>(null);
  const [joiningSelectedNotion, setJoiningSelectedNotion] = useState(false);
  const joinNotion = useMutation(api.notions.join);

  const nearby = useQuery(
    api.statuses.nearby,
    location ? { lat: location.lat, lng: location.lng, radiusMeters: searchRadiusMeters } : "skip",
  );
  const openNotions = useQuery(
    api.notions.open,
    location ? { lat: location.lat, lng: location.lng, radiusMeters: searchRadiusMeters } : "skip",
  );
  const selectedNotion = useQuery(
    api.notions.get,
    selectedNotionId ? { notionId: selectedNotionId } : "skip",
  );

  // The display can be wider than one provider request because it reads from
  // the shared, multi-tile cache filled below.
  const placeDisplayRadiusMeters = Math.min(
    Math.max(searchRadiusMeters, DEFAULT_PLACE_DISPLAY_RADIUS_METERS),
    MAX_PLACE_DISPLAY_RADIUS_METERS,
  );
  const places = useQuery(
    api.places.nearby,
    location && showPlaces
      ? { lat: location.lat, lng: location.lng, radiusMeters: placeDisplayRadiusMeters, limit: 400 }
      : "skip",
  );

  // Cache the tile under the user first, then queue its eight neighbours. A
  // fixed tile has a seven-day Convex TTL, and serializing the queue avoids
  // a burst of Overpass requests when the map opens or the user moves.
  const ensurePlaces = useAction(api.places.ensureNearby);
  const requestedCellsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!location || !showPlaces) return;
    const center = location;
    let cancelled = false;

    async function fillTiles() {
      const tiles = placePrefetchTileCenters(center.lat, center.lng);
      for (const [index, tile] of tiles.entries()) {
        if (cancelled) return;
        const cellKey = placeFetchCellKey(tile.lat, tile.lng, PLACE_TILE_RADIUS_METERS);
        if (requestedCellsRef.current.has(cellKey)) continue;
        requestedCellsRef.current.add(cellKey);
        try {
          await ensurePlaces({ lat: tile.lat, lng: tile.lng, radiusMeters: PLACE_TILE_RADIUS_METERS });
        } catch (error) {
          // Let a later render retry — the provider is best-effort.
          requestedCellsRef.current.delete(cellKey);
          console.warn("Could not refresh nearby places:", error);
        }
        // Keep a small gap between provider requests; the first, visible tile
        // has no delay and the neighbouring tiles fill in unobtrusively.
        if (index < tiles.length - 1 && !cancelled) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 700));
        }
      }
    }

    void fillTiles();
    return () => {
      cancelled = true;
    };
  }, [location, showPlaces, ensurePlaces]);

  const placePins: PlacePin[] = (places ?? []).map((p) => ({
    id: p._id,
    lat: p.lat,
    lng: p.lng,
    name: p.name,
    category: p.category,
    address: p.address,
    openingHours: p.openingHours,
    website: p.website,
    distanceMeters: p.distanceMeters,
  }));

  const statusPins: StatusPin[] = (nearby ?? [])
    .filter((n) => n.user)
    .map((n) => ({ id: n.status._id, lat: n.status.lat, lng: n.status.lng, mood: n.status.mood, name: n.user!.name }));

  const notionPins: NotionPin[] = (openNotions ?? []).map((n) => ({
    id: n._id,
    lat: n.lat,
    lng: n.lng,
    title: n.title,
    type: n.type,
  }));

  async function handleJoinSelectedNotion() {
    if (!selectedNotionId || !userId) return;
    setJoiningSelectedNotion(true);
    try {
      await joinNotion({ notionId: selectedNotionId });
      router.push(`/notion/${selectedNotionId}`);
    } finally {
      setJoiningSelectedNotion(false);
    }
  }

  return (
    <main className="relative h-dvh w-dvw overflow-hidden">
      <RallyMap
        statuses={statusPins}
        notions={notionPins}
        places={placePins}
        onLocate={(lat, lng) => setLocation({ lat, lng })}
        onNotionClick={(id) => setSelectedNotionId(id as Id<"notions">)}
        pickingMeetingPlace={mode === "create" && pickingMeetingPlace}
        onMeetingPlacePick={(place) => {
          setMeetingPlace(place);
          setPickingMeetingPlace(false);
        }}
        radiusMeters={searchRadiusMeters}
        onRadiusChange={(meters) => setSearchRadiusMeters(clampSearchRadius(meters))}
      />
      <div className="pointer-events-none absolute inset-0 z-10 p-4 sm:p-6">
        {userId && (
          <>
            <div className="pointer-events-auto w-fit">
              <button
                onClick={() => setShowProfile((v) => !v)}
                className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-sm font-semibold shadow-xl"
              >
                👤 Profile
              </button>
              {showProfile && (
                <div className="mt-2 w-72">
                  <ProfileEditor />
                </div>
              )}
            </div>
            <div className="pointer-events-auto mt-3 w-72 rounded-2xl border border-neutral-200 bg-white p-3 shadow-xl">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="search-radius" className="text-sm font-semibold">
                Search radius
              </label>
              <output htmlFor="search-radius" className="text-sm font-semibold text-blue-700">
                {formatSearchRadius(searchRadiusMeters)}
              </output>
            </div>
            <input
              id="search-radius"
              type="range"
              min={MIN_SEARCH_RADIUS_METERS}
              max={MAX_SEARCH_RADIUS_METERS}
              step={SEARCH_RADIUS_STEP_METERS}
              value={searchRadiusMeters}
              onChange={(event) => setSearchRadiusMeters(Number(event.target.value))}
              className="mt-2 w-full accent-blue-600"
              aria-describedby="search-radius-help"
            />
            <p id="search-radius-help" className="mt-1 text-xs text-neutral-500">
              Drag the amber handle on the map or use this slider to change who and what Rally searches for.
            </p>
            <label className="mt-3 flex items-center gap-2 border-t border-neutral-100 pt-3 text-sm">
              <input
                type="checkbox"
                checked={showPlaces}
                onChange={(event) => setShowPlaces(event.target.checked)}
                className="accent-blue-600"
              />
              <span className="font-medium">Show real places</span>
              {showPlaces && (
                <span className="ml-auto text-xs text-neutral-500">
                  {places === undefined ? "loading…" : `${places.length} nearby`}
                </span>
              )}
            </label>
            </div>
          </>
        )}
      </div>
      <div className="pointer-events-none absolute inset-0 z-10 flex items-end justify-center p-4 sm:items-center sm:justify-end sm:p-6">
        <div className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-80 flex-col items-center gap-2 overflow-y-auto overscroll-contain pb-1 pr-1 sm:max-h-[calc(100dvh-3rem)] sm:items-end">
          {selectedNotion && (
            <div className="relative">
              <button
                onClick={() => setSelectedNotionId(null)}
                className="absolute right-2 top-2 z-10 rounded-full px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100"
                aria-label="Close Notion preview"
              >
                ×
              </button>
              <NotionCard
                title={selectedNotion.notion.title}
                blurb={selectedNotion.notion.blurb}
                placeName={selectedNotion.notion.placeName}
                memberNames={selectedNotion.members.filter((m) => m.userId !== userId).map((m) => m.user?.name ?? "someone")}
                leaveInMinutes={selectedNotion.notion.leaveInMinutes}
                walkMinutes={selectedNotion.notion.walkMinutes}
                onJoin={handleJoinSelectedNotion}
                joining={joiningSelectedNotion}
              />
            </div>
          )}
          {userId && (
            <div className="flex w-80 overflow-hidden rounded-full border border-neutral-200 bg-white shadow-xl">
              <button
                onClick={() => setMode("down")}
                className={`flex-1 py-1.5 text-sm font-semibold ${
                  mode === "down" ? "bg-blue-600 text-white" : "text-neutral-600"
                }`}
              >
                Down for something
              </button>
              <button
                onClick={() => setMode("discover")}
                className={`flex-1 py-1.5 text-sm font-semibold ${
                  mode === "discover" ? "bg-blue-600 text-white" : "text-neutral-600"
                }`}
              >
                Discover
              </button>
              <button
                onClick={() => setMode("create")}
                className={`flex-1 py-1.5 text-sm font-semibold ${
                  mode === "create" ? "bg-violet-600 text-white" : "text-neutral-600"
                }`}
              >
                Create
              </button>
            </div>
          )}
          {userId && mode === "down" && (
            <DownForSomething location={location} radiusMeters={searchRadiusMeters} />
          )}
          {userId && mode === "discover" && (
            <div className="flex w-80 flex-col gap-2">
              <DiscoverPanel location={location} radiusMeters={searchRadiusMeters} />
              {/* A private Notion never shows on the map, so the name-and-password
                  door (plan.md 3.3) sits next to the browsing one. */}
              <div className="rounded-2xl border border-neutral-200 bg-white p-2 shadow-xl">
                <JoinByName />
              </div>
            </div>
          )}
          {userId && mode === "create" && (
            <CreateNotion
              location={location}
              meetingPlace={meetingPlace}
              pickingMeetingPlace={pickingMeetingPlace}
              onToggleMeetingPlacePicker={() => setPickingMeetingPlace((active) => !active)}
            />
          )}
          {location && (
            <p className="pointer-events-none rounded-full bg-white/90 px-3 py-1 text-xs text-neutral-500 shadow">
              📍 {location.lat.toFixed(4)}, {location.lng.toFixed(4)} · searching within {formatSearchRadius(searchRadiusMeters)}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
