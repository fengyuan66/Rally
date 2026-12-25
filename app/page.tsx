"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { useCurrentUser } from "@/lib/currentUser";
import { DiscoverPanel } from "@/components/DiscoverPanel";
import { FriendsPanel } from "@/components/FriendsPanel";
import { InboxPanel } from "@/components/InboxPanel";
import { ProfileEditor } from "@/components/ProfileEditor";
import { NotionCard } from "@/components/NotionCard";
import { CreateNotion } from "@/components/CreateNotion";
import { JoinByName } from "@/components/JoinByName";
import { MyNotionsPanel } from "@/components/MyNotionsPanel";
import { Id } from "@/convex/_generated/dataModel";
import type { MapPin, MapRoute, MeetingPlacePick, NotionPin, PlacePin, StatusPin, WalkingRoute } from "@/components/RallyMap";
import { type Bounds, type TileRange, tileRangeForView } from "@/lib/placeTiles";
import {
  clampSearchRadius,
  DEFAULT_SEARCH_RADIUS_METERS,
  formatSearchRadius,
  MAX_SEARCH_RADIUS_METERS,
  MIN_SEARCH_RADIUS_METERS,
  SEARCH_RADIUS_STEP_METERS,
} from "@/lib/searchRadius";
import { haversineMeters } from "@/convex/geo";
import { errorText } from "@/lib/errorText";
import { saveLobbyLocation } from "@/lib/lobbyLocation";
import { leaveText } from "@/lib/notionJoin";

// MapLibre touches `window` at import time, so it can't run on the server.
const RallyMap = dynamic(() => import("@/components/RallyMap"), { ssr: false });
const PLACE_QUERY_MOVE_THRESHOLD_METERS = 150;

const CORNER_PANELS = [
  { id: "profile", label: "👤 Profile", Panel: ProfileEditor },
  { id: "friends", label: "👥 Friends", Panel: FriendsPanel },
  { id: "inbox", label: "📥 Inbox", Panel: InboxPanel },
] as const;

export default function Home() {
  const router = useRouter();
  const { user, userId } = useCurrentUser();
  const unread = useQuery(api.notifications.unreadCount, userId ? {} : "skip") ?? 0;
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  // The blue pin follows every GPS reading, while this only moves after a
  // meaningful change, so GPS jitter does not recalculate every place's distance.
  const [placeQueryLocation, setPlaceQueryLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [searchRadiusMeters, setSearchRadiusMeters] = useState(DEFAULT_SEARCH_RADIUS_METERS);
  const [mode, setMode] = useState<"discover" | "mine" | "create" | null>(null);
  const [cornerPanel, setCornerPanel] = useState<(typeof CORNER_PANELS)[number]["id"] | null>(null);
  const OpenPanel = CORNER_PANELS.find((panel) => panel.id === cornerPanel)?.Panel;
  const [showPlaces, setShowPlaces] = useState(true);
  const [meetingPlace, setMeetingPlace] = useState<MeetingPlacePick | null>(null);
  const [pickingMeetingPlace, setPickingMeetingPlace] = useState(false);
  const [selectedNotionId, setSelectedNotionId] = useState<Id<"notions"> | null>(null);
  // Frozen when a pin is clicked: the route answers “how do I get there from
  // where I was when I chose it?”, rather than moving while the route is in
  // flight or while fresh browser location data arrives.
  const [selectedRouteOrigin, setSelectedRouteOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const [joiningSelectedNotion, setJoiningSelectedNotion] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const joinNotion = useMutation(api.notions.join);
  const getWalkingRoute = useAction(api.walking.route);
  const [walkingRoute, setWalkingRoute] = useState<WalkingRoute | null>(null);
  const [walkingRouteError, setWalkingRouteError] = useState<string | null>(null);

  // The Lobby opens where this map is, blue pin and radius included.
  useEffect(() => {
    if (location) saveLobbyLocation({ ...location, radiusMeters: searchRadiusMeters });
  }, [location, searchRadiusMeters]);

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
  // The tapped Notion's map plan — pins and routes — shown as a preview on the
  // discovery map before joining (CM6). Empty for a private Notion the viewer
  // isn't in.
  const selectedPreview = useQuery(
    api.mapFeatures.previewFeatures,
    selectedNotionId ? { notionId: selectedNotionId } : "skip",
  );
  // A set of [lng, lat] points handed to the map to frame; set once per
  // selection so the camera doesn't re-fit on every reactive plan update.
  const [fitBounds, setFitBounds] = useState<[number, number][] | null>(null);
  const lastFittedNotionRef = useRef<string | null>(null);

  const selectedEnterPoint = selectedNotion?.enterPoint;
  useEffect(() => {
    if (!selectedRouteOrigin || !selectedEnterPoint) {
      setWalkingRoute(null);
      setWalkingRouteError(null);
      return;
    }
    let cancelled = false;
    setWalkingRoute(null);
    setWalkingRouteError(null);
    // Route to the ENTER point (where the group gathers to start, CM6), not the
    // Notion's base marker — they coincide until the owner sets a start point.
    void getWalkingRoute({
      from: selectedRouteOrigin,
      to: selectedEnterPoint,
    }).then((route) => {
      if (!cancelled) setWalkingRoute(route);
    }).catch((error) => {
      if (!cancelled) {
        const message = error instanceof Error ? error.message : "Could not calculate the walking route.";
        setWalkingRouteError(message);
        console.warn("Could not calculate walking route:", error);
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRouteOrigin?.lat, selectedRouteOrigin?.lng, selectedEnterPoint?.lat, selectedEnterPoint?.lng, getWalkingRoute]);

  useEffect(() => {
    if (!location) {
      setPlaceQueryLocation(null);
      return;
    }
    setPlaceQueryLocation((previous) =>
      previous &&
      haversineMeters(previous.lat, previous.lng, location.lat, location.lng) <
        PLACE_QUERY_MOVE_THRESHOLD_METERS
        ? previous
        : location,
    );
  }, [location]);

  // Places load for whatever the map is showing, in whole tiles, so a small pan
  // keeps the same query. Null means zoomed out too far for places to help.
  const [placeRange, setPlaceRange] = useState<TileRange | null>(null);
  const handleViewChange = useCallback((bounds: Bounds) => {
    const next = tileRangeForView(bounds);
    setPlaceRange((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
  }, []);
  const places = useQuery(api.places.inView, placeRange && showPlaces ? placeRange : "skip");

  const lastPlacePinsRef = useRef<PlacePin[]>([]);
  const placePins = useMemo<PlacePin[]>(() => {
    if (!showPlaces || !placeRange) return [];
    // Convex returns undefined while switching query arguments. Keeping the
    // last successful result prevents an empty source from flashing onscreen.
    if (places === undefined) return lastPlacePinsRef.current;
    const next = places.map((p) => ({
      id: p._id,
      lat: p.lat,
      lng: p.lng,
      name: p.name,
      category: p.category,
      icon: p.icon,
      address: p.address,
      openingHours: p.openingHours,
      liquorHours: p.liquorHours,
      website: p.website,
      phone: p.phone,
      source: p.source,
      rank: p.rank,
      distanceMeters: placeQueryLocation
        ? Math.round(haversineMeters(placeQueryLocation.lat, placeQueryLocation.lng, p.lat, p.lng))
        : undefined,
    }));
    lastPlacePinsRef.current = next;
    return next;
  }, [places, showPlaces, placeRange, placeQueryLocation]);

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

  // The selected Notion's sandbox plan, mapped into RallyMap's shapes. Only
  // present while a Notion is selected, so the discovery map is otherwise clean.
  const previewPins: MapPin[] = (selectedPreview?.pins ?? []).map((p) => ({
    id: p.id,
    kind: p.kind,
    lat: p.lat,
    lng: p.lng,
    label: p.label ?? undefined,
  }));
  const previewRoutes: MapRoute[] = (selectedPreview?.routes ?? []).map((r) => ({
    id: r.id,
    mode: r.mode,
    coordinates: r.coordinates,
    distanceMeters: r.distanceMeters ?? undefined,
    durationSeconds: r.durationSeconds ?? undefined,
    label: r.label ?? undefined,
    color: r.color ?? undefined,
  }));
  const previewEnterRef = selectedPreview?.enterPinId ?? "base";
  const previewExitRef = selectedPreview?.exitPinId ?? "base";

  // Frame the whole plan once its data has arrived for a freshly tapped Notion:
  // the base point, every pin, and every route vertex. Guarded so a later plan
  // edit (or the route loading) doesn't yank the camera again.
  useEffect(() => {
    if (!selectedNotionId) {
      lastFittedNotionRef.current = null;
      setFitBounds(null);
      return;
    }
    if (!selectedNotion || selectedPreview === undefined) return;
    if (lastFittedNotionRef.current === selectedNotionId) return;
    const coords: [number, number][] = [[selectedNotion.notion.lng, selectedNotion.notion.lat]];
    for (const p of selectedPreview.pins) coords.push([p.lng, p.lat]);
    for (const r of selectedPreview.routes) for (const c of r.coordinates) coords.push([c.lng, c.lat]);
    lastFittedNotionRef.current = selectedNotionId;
    setFitBounds(coords);
  }, [selectedNotionId, selectedNotion, selectedPreview]);

  /** Tapping the open tab again puts it away, so the map stays in view. */
  function toggleMode(next: NonNullable<typeof mode>) {
    setMode((open) => (open === next ? null : next));
  }

  async function handleJoinSelectedNotion() {
    if (!selectedNotionId || !userId) return;
    setJoiningSelectedNotion(true);
    setJoinError(null);
    try {
      await joinNotion({ notionId: selectedNotionId });
      router.push(`/notion/${selectedNotionId}`);
    } catch (cause) {
      setJoinError(errorText(cause));
    } finally {
      setJoiningSelectedNotion(false);
    }
  }

  return (
    <main className="relative h-[calc(100dvh-var(--top-strip,0px))] w-dvw overflow-hidden">
      <RallyMap
        statuses={statusPins}
        notions={notionPins}
        places={placePins}
        onViewChange={handleViewChange}
        onLocate={setLocation}
        onNotionClick={(id) => {
          setSelectedNotionId(id as Id<"notions">);
          setJoinError(null);
          setSelectedRouteOrigin(location ? { ...location } : null);
          setWalkingRouteError(location ? null : "Waiting for your location before calculating a route.");
        }}
        walkingRoute={walkingRoute}
        mapPins={previewPins}
        mapRoutes={previewRoutes}
        enterRef={previewEnterRef}
        exitRef={previewExitRef}
        fitBounds={fitBounds}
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
              <div className="flex gap-2">
                {CORNER_PANELS.map(({ id, label }) => (
                  <button
                    key={id}
                    onClick={() => setCornerPanel((open) => (open === id ? null : id))}
                    aria-expanded={cornerPanel === id}
                    className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-sm font-semibold shadow-xl"
                  >
                    {label}
                    {id === "inbox" && unread > 0 && (
                      <span className="ml-1 rounded-full bg-red-500 px-1.5 text-xs font-bold text-white">
                        {unread}
                        <span className="sr-only"> new</span>
                      </span>
                    )}
                  </button>
                ))}
              </div>
              {OpenPanel && (
                <div className="mt-2 max-h-[60dvh] w-80 overflow-y-auto overscroll-contain">
                  <OpenPanel />
                </div>
              )}
            </div>
            {/* Without a birth date someone counts as under 18, so an empty map
                needs explaining (convex/access.ts). */}
            {user && !user.birthDate && cornerPanel !== "profile" && (
              <button
                onClick={() => setCornerPanel("profile")}
                className="pointer-events-auto mt-3 block w-72 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-left text-sm text-amber-900 shadow-xl"
              >
                <span className="font-semibold">Add your birth date to meet new people.</span> Until
                then, you only see plans with friends, and only friends see yours.
              </button>
            )}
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
                  {!placeRange
                    ? "zoom in to see them"
                    : places === undefined
                      ? "loading…"
                      : places.length === 0
                        ? "none here yet"
                        : `${places.length} on the map`}
                </span>
              )}
            </label>
            </div>
          </>
        )}
      </div>
      <div className="pointer-events-none absolute inset-0 z-10 flex items-end justify-center p-4 sm:items-center sm:justify-end sm:p-6">
        <div className="pointer-events-auto flex max-h-[calc(100dvh-var(--top-strip,0px)-2rem)] w-[20.5rem] flex-col items-center gap-2 overflow-y-auto overscroll-contain p-1 sm:max-h-[calc(100dvh-var(--top-strip,0px)-3rem)] sm:items-end">
          {selectedNotion && (
            <div className="relative">
              <button
                onClick={() => {
                  setSelectedNotionId(null);
                  setSelectedRouteOrigin(null);
                  setWalkingRouteError(null);
                }}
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
                leaves={leaveText(selectedNotion.notion)}
                walkMinutes={walkingRoute ? Math.max(1, Math.ceil(walkingRoute.durationSeconds / 60)) : null}
                walkingRouteError={walkingRouteError}
                sponsorName={selectedNotion.notion.sponsor?.businessName ?? null}
                requiresApproval={selectedNotion.notion.requiresApproval === true}
                hasStrangers={selectedNotion.hasStrangers}
                refusal={selectedNotion.joinRefusal}
                error={joinError}
                onJoin={handleJoinSelectedNotion}
                joining={joiningSelectedNotion}
              />
            </div>
          )}
          {userId && (
            <Link
              href="/lobby"
              className="block w-80 rounded-2xl bg-blue-600 px-4 py-3 text-center text-white shadow-xl hover:bg-blue-700"
            >
              <span className="block text-lg font-bold">✋ Find Your People</span>
              <span className="block text-sm text-blue-100">
                {statusPins.length === 0
                  ? "Step into the Lobby"
                  : statusPins.length === 1
                    ? "1 person in the Lobby has a hand up"
                    : `${statusPins.length} people in the Lobby have a hand up`}
              </span>
            </Link>
          )}
          {userId && (
            <div className="flex w-80 shrink-0 overflow-hidden rounded-full border border-neutral-200 bg-white shadow-xl">
              <button
                onClick={() => toggleMode("discover")}
                className={`flex-1 py-1.5 text-sm font-semibold ${
                  mode === "discover" ? "bg-blue-600 text-white" : "text-neutral-600"
                }`}
              >
                Discover
              </button>
              <button
                onClick={() => toggleMode("mine")}
                className={`flex-1 py-1.5 text-sm font-semibold ${
                  mode === "mine" ? "bg-blue-600 text-white" : "text-neutral-600"
                }`}
              >
                My Notions
              </button>
              <button
                onClick={() => toggleMode("create")}
                className={`flex-1 py-1.5 text-sm font-semibold ${
                  mode === "create" ? "bg-violet-600 text-white" : "text-neutral-600"
                }`}
              >
                Create
              </button>
            </div>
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
          {userId && mode === "mine" && <MyNotionsPanel />}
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
