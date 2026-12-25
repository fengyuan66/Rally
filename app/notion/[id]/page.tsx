"use client";

import dynamic from "next/dynamic";
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useCurrentUser } from "@/lib/currentUser";
import { clockTime } from "@/lib/clock";
import { errorText } from "@/lib/errorText";
import { moodById } from "@/lib/moods";
import { leaveText } from "@/lib/notionJoin";
import { MinimumNote } from "@/components/MinimumNote";
import { SafetyNote } from "@/components/SafetyNote";
import { VotingPanel } from "@/components/VotingPanel";
import { SchedulingPanel } from "@/components/SchedulingPanel";
import { BillSplitPanel } from "@/components/BillSplitPanel";
import { EquipmentList } from "@/components/EquipmentList";
import { TripPlanner } from "@/components/TripPlanner";
import { ReviewPanel } from "@/components/ReviewPanel";
import { ContactSharePanel } from "@/components/ContactSharePanel";
import { CheckInPanel } from "@/components/CheckInPanel";
import { InvitePanel } from "@/components/InvitePanel";
import { ConnectionsPanel } from "@/components/ConnectionsPanel";
import { CloseNotion } from "@/components/CloseNotion";
import { LeaveNotion } from "@/components/LeaveNotion";
import { SupervisionPanel, READY as SUPERVISION_READY } from "@/components/SupervisionPanel";
import { SafehandPanel, READY as SAFEHAND_READY } from "@/components/SafehandPanel";
import { LetFriendKnow, READY as LET_FRIEND_KNOW_READY } from "@/components/LetFriendKnow";
import { HelperPanel, READY as HELPER_READY } from "@/components/HelperPanel";
import { AfterwardsPanel, READY as AFTERWARDS_READY } from "@/components/AfterwardsPanel";
import { MapToolbar, type MapTool, type PinKind } from "@/components/MapToolbar";
import type { DrawTool, MapFocus, MapPin, MapRoute, NotionPin, RouteDraft, StatusPin, TripStop, WalkingRoute } from "@/components/RallyMap";

const RallyMap = dynamic(() => import("@/components/RallyMap"), { ssr: false });

// `ready: false` hides a tab completely. Each slot's own component file decides
// (its READY flag), so turning a feature on never means editing this page.
const TABS = [
  { id: "chat", label: "💬 Chat" },
  { id: "invite", label: "🔗 Invite" },
  { id: "connect", label: "🔌 Connect" },
  { id: "checkin", label: "📍 Check in" },
  { id: "vote", label: "🗳️ Vote" },
  { id: "schedule", label: "📅 Schedule" },
  { id: "split", label: "💸 Split" },
  { id: "gear", label: "🎒 Gear" },
  { id: "trip", label: "🗺️ Trip" },
  { id: "helper", label: "🤖 Helper", ready: HELPER_READY },
  {
    id: "safety",
    label: "🛟 Safety",
    ready: LET_FRIEND_KNOW_READY || SUPERVISION_READY || SAFEHAND_READY,
  },
  // Reviews only exist after the activity, so this tab is filtered out of the
  // bar until the Notion closes (plan.md section 3.5).
  { id: "review", label: "⭐ Review", closedOnly: true },
  // Opt-in contact sharing is an after-the-activity step too (plan.md 3.6).
  { id: "contacts", label: "📇 Contacts", closedOnly: true },
  { id: "afterwards", label: "👋 Afterwards", closedOnly: true, ready: AFTERWARDS_READY },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function NotionRoom({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const notionId = id as Id<"notions">;
  const router = useRouter();
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(390);
  const [draft, setDraft] = useState("");
  const [tab, setTab] = useState<TabId | null>(null);
  const [walkingRoute, setWalkingRoute] = useState<WalkingRoute | null>(null);
  const [mapTool, setMapTool] = useState<MapTool>("select");
  const [pinKind, setPinKind] = useState<PinKind>("waypoint");

  const data = useQuery(api.notions.get, { notionId });
  const { userId } = useCurrentUser();
  // The room's group tools are member-only on the server now, so don't ask for
  // them until we know this user is in the room.
  const isMember =
    data && userId ? data.members.some((m) => m.userId === userId) : false;
  const {
    results: recentMessages,
    status: messagesStatus,
    loadMore: loadOlderMessages,
  } = usePaginatedQuery(api.messages.list, isMember ? { notionId } : "skip", { initialNumItems: 50 });
  // The chat opens at its newest message and follows new ones, not older ones being loaded.
  const chatBox = useRef<HTMLDivElement>(null);
  const newestMessageId = recentMessages[0]?._id;
  useEffect(() => {
    if (chatBox.current) chatBox.current.scrollTop = chatBox.current.scrollHeight;
  }, [newestMessageId, tab]);
  const joinNotion = useMutation(api.notions.join);
  const getWalkingRoute = useAction(api.walking.route);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const nearby = useQuery(
    api.statuses.nearby,
    location ? { lat: location.lat, lng: location.lng, radiusMeters: 5000 } : "skip",
  );
  const openNotions = useQuery(
    api.notions.open,
    location ? { lat: location.lat, lng: location.lng, radiusMeters: 5000 } : "skip",
  );
  const send = useMutation(api.messages.send);
  // Member-only on the server, so it waits on the same gate the tools do.
  const geofence = useQuery(api.checkins.geofence, isMember ? { notionId } : "skip");
  const mapPins = useQuery(api.mapFeatures.listPins, isMember ? { notionId } : "skip");
  const addPin = useMutation(api.mapFeatures.addPin);

  // Co-create map routes (CM2/CM3, DOCUMENTATION/collabmap.md). Deleting a
  // route lives on MapToolbar itself (it already queries the list to render
  // it), so the page only needs the mutations that drive live drawing.
  const routes = useQuery(api.mapFeatures.listRoutes, isMember ? { notionId } : "skip");
  const addRoute = useMutation(api.mapFeatures.addRoute);
  const snapRoute = useAction(api.mapFeatures.snapRoute);
  // Moving the meeting point and the ENTER/EXIT points (CM5, collabmap.md).
  // All three are owner-only on the server; the map only surfaces the controls
  // to the owner, but the server is the real gate.
  const deletePin = useMutation(api.mapFeatures.deletePin);
  const updateLocation = useMutation(api.notions.updateLocation);
  const setEnterPoint = useMutation(api.notions.setEnterPoint);
  const setExitPoint = useMutation(api.notions.setExitPoint);
  // Located trip steps, already in itinerary order from the server. Memoized so
  // the map only redraws the path when the itinerary really changes.
  const tripItems = useQuery(api.tripPlanner.list, isMember ? { notionId } : "skip");
  const tripStops = useMemo<TripStop[]>(
    () =>
      (tripItems ?? []).flatMap((item) =>
        item.lat === undefined || item.lng === undefined
          ? []
          : [{ id: item._id, lat: item.lat, lng: item.lng, name: item.label }],
      ),
    [tripItems],
  );
  // "View on map" from the Trip and Vote tabs. A new object each time, so
  // asking for the same place twice still moves the map back to it.
  const [mapFocus, setMapFocus] = useState<MapFocus | null>(null);
  const viewOnMap = useCallback((spot: MapFocus) => {
    setMapFocus({ ...spot });
    // On a phone the panel covers most of the map, so get it out of the way.
    if (window.innerWidth < 640) setSidebarOpen(false);
  }, []);
  const [snapping, setSnapping] = useState(false);
  // Surfaced in MapToolbar when the road-snapping/auto-route call to ORS
  // fails (e.g. rate-limited) — the route is still saved as a straight line
  // in that case (see handleSaveRoute/handleRequestSnap below), so this is
  // purely informational, not a "your work was lost" error.
  const [routeError, setRouteError] = useState<string | null>(null);
  // The tool grid lives in one place (MapToolbar) but only "draw"/"freedraw"/
  // "auto" mean anything to RallyMap's drawing logic — "select"/"addPin"
  // both collapse to "none" there.
  const drawTool: DrawTool =
    mapTool === "draw" || mapTool === "freedraw" || mapTool === "auto" ? mapTool : "none";

  // A rate limit or network blip on the routing provider must never mean the
  // route someone just drew silently vanishes — that's strictly worse than a
  // route that's a straight line instead of road-snapped. Every save path
  // below falls back to the raw points on failure, and surfaces why via
  // `routeError` instead of only logging it.
  function explainRouteFailure(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("429") || /rate limit/i.test(message)) {
      return "Road-snapping hit a rate limit — saved as a straight line instead.";
    }
    return "Couldn't snap to roads — saved as a straight line instead.";
  }

  async function handleSaveRoute(draft: RouteDraft) {
    if (draft.mode === "freedraw") {
      await addRoute({ notionId, mode: "freedraw", coordinates: draft.coordinates });
      return;
    }
    // Auto-route: turn the two raw clicks into a real walking path first.
    try {
      const result = await getWalkingRoute({ waypoints: draft.coordinates });
      await addRoute({
        notionId,
        mode: "auto",
        coordinates: result.coordinates.map(([lng, lat]) => ({ lat, lng })),
        distanceMeters: result.distanceMeters,
        durationSeconds: result.durationSeconds,
      });
    } catch (error) {
      console.warn("Could not auto-route, saving a straight line instead:", error);
      setRouteError(explainRouteFailure(error));
      await addRoute({ notionId, mode: "auto", coordinates: draft.coordinates });
    }
  }

  async function handleRequestSnap(vertices: { lat: number; lng: number }[]) {
    setSnapping(true);
    try {
      const snapped = await snapRoute({ notionId, waypoints: vertices });
      await addRoute({
        notionId,
        mode: "drawn",
        coordinates: snapped.coordinates,
        distanceMeters: snapped.distanceMeters,
        durationSeconds: snapped.durationSeconds,
      });
    } catch (error) {
      console.warn("Could not snap route to roads, saving a straight line instead:", error);
      setRouteError(explainRouteFailure(error));
      await addRoute({ notionId, mode: "drawn", coordinates: vertices });
    } finally {
      setSnapping(false);
    }
  }

  // Live road-snap for the "draw" tool (see RallyMap's onPreviewRoute doc
  // comment): reuses the same walking-route action as auto-route and the
  // venue walking line. RallyMap only calls this once per anchor dropped
  // (a click), never on hover, so it can't hit a rate limit no matter how
  // long or fast someone moves the mouse between clicks.
  async function handlePreviewRoute(
    waypoints: { lat: number; lng: number }[],
  ): Promise<{ lat: number; lng: number }[] | null> {
    if (waypoints.length < 2) return null;
    try {
      const result = await getWalkingRoute({ waypoints });
      return result.coordinates.map(([lng, lat]) => ({ lat, lng }));
    } catch (error) {
      console.warn("Could not preview a snapped route:", error);
      return null;
    }
  }

  // Self-dismisses so a rate-limit notice from five minutes ago doesn't
  // linger in the toolbar forever if nobody clicks it away.
  useEffect(() => {
    if (!routeError) return;
    const timer = setTimeout(() => setRouteError(null), 8000);
    return () => clearTimeout(timer);
  }, [routeError]);

  const enterPoint = data?.enterPoint;
  useEffect(() => {
    if (!location || !enterPoint) {
      setWalkingRoute(null);
      return;
    }
    let cancelled = false;
    setWalkingRoute(null);
    // The walking line always leads to the ENTER point — where the group
    // actually gathers to start (CM6) — which defaults to the base point.
    void getWalkingRoute({
      from: location,
      to: enterPoint,
    }).then((route) => {
      if (!cancelled) setWalkingRoute(route);
    }).catch((error) => {
      console.warn("Could not calculate walking route:", error);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location?.lat, location?.lng, enterPoint?.lat, enterPoint?.lng, getWalkingRoute]);

  if (data === undefined || !userId) {
    return <main className="flex h-dvh items-center justify-center">Loading…</main>;
  }
  if (data === null) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="font-semibold">You can’t open this plan</p>
        <p className="max-w-xs text-sm text-neutral-500">
          It’s invite-only, or it doesn’t exist any more. If someone sent you an invite link, open
          that instead.
        </p>
        <button onClick={() => router.push("/")} className="rounded-xl border border-neutral-300 px-5 py-2 font-semibold">
          Back to map
        </button>
      </main>
    );
  }

  // Reached by tapping another pin from inside a room, or by a shared link.
  if (!isMember) {
    const askFirst = data.notion.requiresApproval && !data.isInvited;
    const waiting = data.myJoinRequest === "pending" && !data.isInvited;
    const standing = () => {
      if (data.joinRefusal) return data.joinRefusal;
      if (data.isFull) return "This Notion is full.";
      if (data.isInvited) return "You’re invited. Join to see the chat and the group tools.";
      if (waiting) return "Request sent. Waiting for the owner to let you in.";
      if (data.myJoinRequest === "denied") return "The owner declined your request to join.";
      if (askFirst) return "The owner approves who joins. Ask, and they’ll let you in.";
      return "Join to see the chat and the group tools.";
    };
    return (
      <main className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <div>
          <h1 className="text-xl font-bold">{data.notion.title}</h1>
          <p className="mt-1 text-neutral-600">{data.notion.blurb}</p>
          <p className="mt-1 text-sm text-neutral-500">
            {data.notion.placeName} · {data.notion.walkMinutes}-min walk
          </p>
        </div>
        <p className="text-sm text-neutral-500">
          {standing()}
        </p>
        {data.hasStrangers && !data.joinRefusal && <SafetyNote />}
        {joinError && <p className="text-sm text-red-600">{joinError}</p>}
        <div className="flex gap-2">
          <button
            onClick={async () => {
              setJoining(true);
              setJoinError(null);
              try {
                await joinNotion({ notionId });
              } catch (cause) {
                setJoinError(errorText(cause, "Couldn’t join."));
              } finally {
                setJoining(false);
              }
            }}
            disabled={
              joining ||
              data.notion.state === "closed" ||
              data.joinRefusal !== null ||
              data.isFull ||
              waiting
            }
            className="rounded-xl bg-blue-600 px-5 py-2 font-semibold text-white disabled:opacity-50"
          >
            {data.notion.state === "closed"
              ? "Closed"
              : joining
                ? "Sending…"
                : waiting
                  ? "Request pending"
                  : askFirst
                    ? "Request to join"
                    : "JOIN"}
          </button>
          <button onClick={() => router.push("/")} className="rounded-xl border border-neutral-300 px-5 py-2 font-semibold">
            Back to map
          </button>
        </div>
      </main>
    );
  }

  if (messagesStatus === "LoadingFirstPage") {
    return <main className="flex h-dvh items-center justify-center">Loading…</main>;
  }

  const currentUserId = userId;
  // The server returns newest first; chat reads oldest at the top.
  const messages = [...recentMessages].reverse();
  const { notion, members } = data;
  // Falls back to the Notion's own meeting point so "attach a place" search
  // in the group tools still works before the browser's live GPS fix lands.
  const toolsLocation = location ?? { lat: notion.lat, lng: notion.lng };
  const isOwner = notion.createdBy === currentUserId;
  const isClosed = notion.state === "closed";
  // Closed for want of yeses: it never happened, so there is nobody to review.
  const fellThrough = notion.planState === "fell_through";
  const visibleTabs = TABS.filter(
    (item) =>
      (!("closedOnly" in item) || isClosed) &&
      (!("ready" in item) || item.ready) &&
      !((item.id === "review" || item.id === "afterwards") && fellThrough),
    // Once it is over, what comes after goes first: a phone shows about four tabs.
  ).sort((a, b) => Number("closedOnly" in b) - Number("closedOnly" in a));
  const slotProps = { notionId, userId: currentUserId, isOwner, closed: isClosed };
  // A closed room opens on the review step; anything else opens on chat. An
  // explicit pick wins, unless that tab has since disappeared.
  const fallbackTab: TabId = isClosed && !fellThrough ? "review" : "chat";
  const activeTab: TabId = visibleTabs.some((item) => item.id === tab)
    ? (tab as TabId)
    : fallbackTab;
  const mood = moodById(notion.mood);
  const leaves = leaveText(notion);
  const statusPins: StatusPin[] = (nearby ?? [])
    .filter((entry) => entry.user)
    .map((entry) => ({
      id: entry.status._id,
      lat: entry.status.lat,
      lng: entry.status.lng,
      mood: entry.status.mood,
      name: entry.user!.name,
    }));
  const notionPins: NotionPin[] = (openNotions ?? []).map((entry) => ({
    id: entry._id,
    lat: entry.lat,
    lng: entry.lng,
    title: entry.title,
    type: entry.type,
  }));
  const roomMapPins: MapPin[] = (mapPins ?? []).map((pin) => ({
    id: pin._id,
    kind: pin.kind,
    lat: pin.lat,
    lng: pin.lng,
    label: pin.label,
  }));

  async function handleMapClick(pick: { lat: number; lng: number }) {
    await addPin({ notionId, kind: pinKind, lat: pick.lat, lng: pick.lng });
  }

  // The Notion's own meeting point, drawn as the base marker with ENTER/EXIT
  // halos (CM5). Its color follows the visibility, matching the home-map dots.
  const NOTION_BASE_COLOR: Record<typeof notion.type, string> = {
    public: "#16a34a",
    private: "#7c3aed",
    business: "#ea580c",
  };
  const notionBase = {
    lat: notion.lat,
    lng: notion.lng,
    color: NOTION_BASE_COLOR[notion.type],
    label: notion.placeName,
  };
  // Which point is ENTER / EXIT. An unset id means the base point is the role,
  // which the map renders as "base".
  const enterRef: string = notion.enterPinId ?? "base";
  const exitRef: string = notion.exitPinId ?? "base";

  async function handleMoveBase(pick: { lat: number; lng: number }) {
    await updateLocation({
      notionId,
      lat: pick.lat,
      lng: pick.lng,
      placeName: `Dropped pin · ${pick.lat.toFixed(4)}, ${pick.lng.toFixed(4)}`,
    });
  }
  async function handleSetEnterPoint(ref: string) {
    await setEnterPoint({ notionId, pinId: ref === "base" ? null : (ref as Id<"mapPins">) });
  }
  async function handleSetExitPoint(ref: string) {
    await setExitPoint({ notionId, pinId: ref === "base" ? null : (ref as Id<"mapPins">) });
  }
  async function handleDeletePin(pinId: string) {
    await deletePin({ pinId: pinId as Id<"mapPins"> });
  }

  const mapRoutes: MapRoute[] = (routes ?? []).map((r) => ({
    id: r._id,
    mode: r.mode,
    coordinates: r.coordinates,
    distanceMeters: r.distanceMeters,
    durationSeconds: r.durationSeconds,
    label: r.label,
    color: r.color,
  }));

  async function handleSend() {
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    await send({ notionId, body });
  }

  return (
    <main className="relative flex h-[calc(100dvh-var(--top-strip,0px))] w-dvw overflow-hidden bg-neutral-100">
      <section className="relative min-w-0 flex-1">
        <RallyMap
          statuses={statusPins}
          notions={notionPins}
          onLocate={setLocation}
          onNotionClick={(clickedId) => {
            if (clickedId !== notionId) router.push(`/notion/${clickedId}`);
          }}
          walkingRoute={walkingRoute}
          checkInGeofence={notion.state !== "closed" ? geofence ?? null : null}
          mapPins={roomMapPins}
          pickingPin={mapTool === "addPin"}
          onMapClick={handleMapClick}
          mapRoutes={mapRoutes}
          tripStops={tripStops}
          focus={mapFocus}
          activeTool={drawTool}
          onSaveRoute={handleSaveRoute}
          onRequestSnap={handleRequestSnap}
          onPreviewRoute={handlePreviewRoute}
          notionBase={notionBase}
          isOwner={isOwner}
          enterRef={enterRef}
          exitRef={exitRef}
          onMoveBase={handleMoveBase}
          onSetEnterPoint={handleSetEnterPoint}
          onSetExitPoint={handleSetExitPoint}
          onDeletePin={handleDeletePin}
        />
        <MapToolbar
          notionId={notionId}
          tool={mapTool}
          onToolChange={setMapTool}
          pinKind={pinKind}
          onPinKindChange={setPinKind}
          snapping={snapping}
          routeError={routeError}
          onDismissRouteError={() => setRouteError(null)}
        />
        {!sidebarOpen && (
          <button
            onClick={() => setSidebarOpen(true)}
            className="absolute right-4 top-4 max-sm:bottom-12 max-sm:top-auto rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold shadow-lg"
          >
            ☰ Open controls
          </button>
        )}
      </section>

      {sidebarOpen && (
        <aside
          // On a phone the panel covers the map, and "Hide" brings the map back.
          // Nothing in it may shrink: the panel scrolls instead.
          className="z-10 flex h-full shrink-0 flex-col overflow-y-auto border-l border-neutral-200 bg-white p-4 shadow-xl max-sm:absolute max-sm:inset-0 max-sm:z-20 max-sm:!w-full [&>*]:shrink-0"
          style={{ width: `clamp(280px, ${sidebarWidth}px, 70vw)` }}
        >
          <div className="flex items-start justify-between gap-3">
            <button onClick={() => router.push("/")} className="text-sm text-neutral-500">
              ← map
            </button>
            <button onClick={() => setSidebarOpen(false)} className="rounded-lg px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100">
              <span className="sm:hidden">Show map</span>
              <span className="max-sm:hidden">Hide</span>
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2 max-sm:hidden">
            <label htmlFor="sidebar-width" className="text-xs font-medium text-neutral-500">Panel width</label>
            <input id="sidebar-width" type="range" min="280" max="640" step="10" value={sidebarWidth} onChange={(event) => setSidebarWidth(Number(event.target.value))} className="min-w-0 flex-1 accent-blue-600" />
          </div>

          <header className="mt-3">
            {notion.sponsor && (
              <p className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
                📣 Sponsored by {notion.sponsor.businessName}
              </p>
            )}
            <h1 className="text-xl font-bold">{mood?.emoji} {notion.title}</h1>
            <p className="text-neutral-600">{notion.blurb}</p>
            <p className="mt-1 text-sm text-neutral-500">{notion.placeName}{notion.placeAddress ? ` · ${notion.placeAddress}` : ""}{leaves && !leaves.startsWith("starts ") && ` · ${leaves}`}{notion.state !== "closed" && walkingRoute && ` · ${Math.max(1, Math.ceil(walkingRoute.durationSeconds / 60))}-min walk`}</p>
            {notion.startsAt !== undefined && (
              <p className="mt-1 text-sm text-neutral-500">🕒 {clockTime(notion.startsAt)}</p>
            )}
            {notion.endsAt !== undefined && (
              <p className="mt-1 text-sm text-neutral-500">🏁 ends {clockTime(notion.endsAt)}</p>
            )}
            <p className="mt-1 text-sm text-neutral-500">
              {notion.state === "closed" ? "Closed" : `Open · ${notion.type}`}
              {notion.requiresApproval ? " · approval required" : ""}
              {notion.memberCap !== undefined ? ` · ${data.memberCount}/${notion.memberCap}` : ""}
            </p>
            {notion.calledOff && (
              <p className="mt-2 rounded-lg bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
                This one was called off before it started. Nobody counts as a no-show, and hands that
                were up are back up in the Lobby.
              </p>
            )}
            {notion.planState && notion.minYeses !== undefined && notion.answerBy !== undefined &&
              !notion.calledOff && (!isClosed || fellThrough) && (
              <MinimumNote
                planState={notion.planState}
                minYeses={notion.minYeses}
                answerBy={notion.answerBy}
                memberCount={data.memberCount}
              />
            )}
            {notion.houseRules && (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                📋 {notion.houseRules}
              </p>
            )}
          </header>

          <div className="mt-3 flex flex-wrap gap-2">
            {members.map((member) => (
              <span key={member._id} className="rounded-full bg-neutral-100 px-3 py-1 text-sm">
                {member.user?.name ?? "someone"} {member.role === "owner" && "👑"}
              </span>
            ))}
          </div>

          <div className="mt-3 flex gap-1 overflow-x-auto">
            {visibleTabs.map((item) => (
              <button key={item.id} onClick={() => setTab(item.id)} className={`whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold ${activeTab === item.id ? "bg-blue-600 text-white" : "bg-neutral-100 text-neutral-600"}`}>
                {item.label}
                {item.id === "invite" && isOwner && data.pendingRequestCount > 0 && (
                  <span className="ml-1 rounded-full bg-red-500 px-1.5 text-xs font-bold text-white">
                    {data.pendingRequestCount}
                  </span>
                )}
              </button>
            ))}
          </div>

          {activeTab === "chat" ? (
            <>
              <div ref={chatBox} className="mt-3 min-h-44 flex-1 space-y-2 overflow-y-auto rounded-xl bg-neutral-50 p-3">
                {(messagesStatus === "CanLoadMore" || messagesStatus === "LoadingMore") && <button onClick={() => loadOlderMessages(50)} disabled={messagesStatus === "LoadingMore"} className="w-full text-xs font-semibold text-blue-600">{messagesStatus === "LoadingMore" ? "Loading…" : "Load older messages"}</button>}
                {messages.length === 0 && <p className="text-sm text-neutral-400">No messages yet.</p>}
                {messages.map((message) => <div key={message._id} className="text-sm"><span className="font-semibold">{message.user?.name ?? "someone"}: </span>{message.body}</div>)}
              </div>
              {!isClosed && <div className="mt-3 flex gap-2"><input value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => event.key === "Enter" && handleSend()} placeholder="Say something…" className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm" /><button onClick={handleSend} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Send</button></div>}
            </>
          ) : (
            <div className="mt-3 grow pb-2">
              {activeTab === "invite" && <InvitePanel notionId={notionId} isOwner={isOwner} />}
              {activeTab === "connect" && <ConnectionsPanel notionId={notionId} isOwner={isOwner} />}
              {activeTab === "checkin" && <CheckInPanel notionId={notionId} userId={currentUserId} closed={isClosed} />}
              {activeTab === "vote" && <VotingPanel notionId={notionId} location={toolsLocation} onViewOnMap={viewOnMap} />}
              {activeTab === "schedule" && <SchedulingPanel notionId={notionId} userId={currentUserId} />}
              {activeTab === "split" && <BillSplitPanel notionId={notionId} />}
              {activeTab === "gear" && <EquipmentList notionId={notionId} userId={currentUserId} />}
              {activeTab === "trip" && <TripPlanner notionId={notionId} location={toolsLocation} onViewOnMap={viewOnMap} />}
              {activeTab === "helper" && <HelperPanel {...slotProps} />}
              {activeTab === "safety" && (
                <div className="space-y-3">
                  {LET_FRIEND_KNOW_READY && <LetFriendKnow {...slotProps} />}
                  {SUPERVISION_READY && <SupervisionPanel {...slotProps} />}
                  {SAFEHAND_READY && <SafehandPanel {...slotProps} />}
                </div>
              )}
              {activeTab === "review" && <ReviewPanel notionId={notionId} />}
              {activeTab === "contacts" && <ContactSharePanel notionId={notionId} />}
              {activeTab === "afterwards" && <AfterwardsPanel {...slotProps} />}
            </div>
          )}

          <LeaveNotion
            notionId={notionId}
            isOwner={isOwner}
            members={members}
            currentUserId={currentUserId}
          />
          {isOwner && !isClosed && (
            <CloseNotion
              notionId={notionId}
              happened={
                notion.planState !== "gathering" &&
                (notion.startsAt === undefined || notion.startsAt <= Date.now())
              }
            />
          )}
        </aside>
      )}
    </main>
  );
}
