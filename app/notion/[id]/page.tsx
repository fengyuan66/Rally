"use client";

import dynamic from "next/dynamic";
import { use, useEffect, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useCurrentUser } from "@/lib/currentUser";
import { moodById } from "@/lib/moods";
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
import { LeaveNotion } from "@/components/LeaveNotion";
import { MapToolbar, type MapTool, type PinKind } from "@/components/MapToolbar";
import type { MapPin, MapRoute, NotionPin, RouteDraft, StatusPin, WalkingRoute } from "@/components/RallyMap";

const RallyMap = dynamic(() => import("@/components/RallyMap"), { ssr: false });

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
  // Reviews only exist after the activity, so this tab is filtered out of the
  // bar until the Notion closes (plan.md section 3.5).
  { id: "review", label: "⭐ Review", closedOnly: true },
  // Opt-in contact sharing is an after-the-activity step too (plan.md 3.6).
  { id: "contacts", label: "📇 Contacts", closedOnly: true },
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
  const messages = useQuery(api.messages.list, isMember ? { notionId } : "skip");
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
  const close = useMutation(api.notions.close);
  // Member-only on the server, so it waits on the same gate the tools do.
  const geofence = useQuery(api.checkins.geofence, isMember ? { notionId } : "skip");
  const mapPins = useQuery(api.mapFeatures.listPins, isMember ? { notionId } : "skip");
  const addPin = useMutation(api.mapFeatures.addPin);

  // Co-create map routes (CM2/CM3, DOCUMENTATION/collabmap.md).
  const routes = useQuery(api.mapFeatures.listRoutes, isMember ? { notionId } : "skip");
  const addRoute = useMutation(api.mapFeatures.addRoute);
  const deleteRouteMutation = useMutation(api.mapFeatures.deleteRoute);
  const snapRoute = useAction(api.mapFeatures.snapRoute);
  const [snapping, setSnapping] = useState(false);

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
      console.warn("Could not auto-route:", error);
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
      console.warn("Could not snap route to roads:", error);
    } finally {
      setSnapping(false);
    }
  }

  async function handleDeleteRoute(routeId: string) {
    await deleteRouteMutation({ routeId: routeId as Id<"mapRoutes"> });
  }

  useEffect(() => {
    if (!location || !data) {
      setWalkingRoute(null);
      return;
    }
    let cancelled = false;
    setWalkingRoute(null);
    void getWalkingRoute({
      from: location,
      to: { lat: data.notion.lat, lng: data.notion.lng },
    }).then((route) => {
      if (!cancelled) setWalkingRoute(route);
    }).catch((error) => {
      console.warn("Could not calculate walking route:", error);
    });
    return () => { cancelled = true; };
  }, [location?.lat, location?.lng, data?.notion.lat, data?.notion.lng, getWalkingRoute]);

  if (data === undefined || !userId) {
    return <main className="flex h-dvh items-center justify-center">Loading…</main>;
  }
  if (data === null) {
    return <main className="flex h-dvh items-center justify-center">This Notion doesn&apos;t exist.</main>;
  }

  // Reached by tapping another pin from inside a room, or by a shared link.
  if (!isMember) {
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
          {data.myJoinRequest === "pending"
            ? "Request sent. Waiting for the owner to let you in."
            : data.myJoinRequest === "denied"
              ? "The owner declined your request to join."
              : data.notion.type === "private"
                ? "This one is invite-only. Open its invite link, or join with its name and password."
                : data.isFull
                  ? "This Notion is full."
                  : data.notion.requiresApproval
                    ? "The owner approves who joins. Ask, and they’ll let you in."
                    : "Join to see the chat and the group tools."}
        </p>
        {joinError && <p className="text-sm text-red-600">{joinError}</p>}
        <div className="flex gap-2">
          <button
            onClick={async () => {
              setJoining(true);
              setJoinError(null);
              try {
                await joinNotion({ notionId });
              } catch (cause) {
                setJoinError(cause instanceof Error ? cause.message : "Couldn’t join.");
              } finally {
                setJoining(false);
              }
            }}
            disabled={
              joining ||
              data.notion.state === "closed" ||
              data.notion.type === "private" ||
              data.isFull ||
              data.myJoinRequest === "pending"
            }
            className="rounded-xl bg-blue-600 px-5 py-2 font-semibold text-white disabled:opacity-50"
          >
            {data.notion.state === "closed"
              ? "Closed"
              : joining
                ? "Sending…"
                : data.myJoinRequest === "pending"
                  ? "Request pending"
                  : data.notion.requiresApproval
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

  if (messages === undefined) {
    return <main className="flex h-dvh items-center justify-center">Loading…</main>;
  }

  const currentUserId = userId;
  const { notion, members } = data;
  // Falls back to the Notion's own meeting point so "attach a place" search
  // in the group tools still works before the browser's live GPS fix lands.
  const toolsLocation = location ?? { lat: notion.lat, lng: notion.lng };
  const isOwner = notion.createdBy === currentUserId;
  const isClosed = notion.state === "closed";
  const visibleTabs = TABS.filter((item) => !("closedOnly" in item) || isClosed);
  // A closed room opens on the review step; anything else opens on chat. An
  // explicit pick wins, unless that tab has since disappeared.
  const fallbackTab: TabId = isClosed ? "review" : "chat";
  const activeTab: TabId = visibleTabs.some((item) => item.id === tab)
    ? (tab as TabId)
    : fallbackTab;
  const mood = moodById(notion.mood);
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

  async function handleClose() {
    await close({ notionId });
    router.push("/");
  }

  return (
    <main className="flex h-dvh w-dvw overflow-hidden bg-neutral-100">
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
          onSaveRoute={handleSaveRoute}
          onRequestSnap={handleRequestSnap}
          snapping={snapping}
          onDeleteRoute={handleDeleteRoute}
        />
        <MapToolbar
          notionId={notionId}
          tool={mapTool}
          onToolChange={setMapTool}
          pinKind={pinKind}
          onPinKindChange={setPinKind}
        />
        {!sidebarOpen && (
          <button
            onClick={() => setSidebarOpen(true)}
            className="absolute right-4 top-4 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold shadow-lg"
          >
            ☰ Open controls
          </button>
        )}
      </section>

      {sidebarOpen && (
        <aside
          className="z-10 flex h-full shrink-0 flex-col overflow-y-auto border-l border-neutral-200 bg-white p-4 shadow-xl"
          style={{ width: `clamp(280px, ${sidebarWidth}px, 70vw)` }}
        >
          <div className="flex items-start justify-between gap-3">
            <button onClick={() => router.push("/")} className="text-sm text-neutral-500">
              ← map
            </button>
            <button onClick={() => setSidebarOpen(false)} className="rounded-lg px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100">
              Hide
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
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
            <p className="mt-1 text-sm text-neutral-500">{notion.placeName}{notion.placeAddress ? ` · ${notion.placeAddress}` : ""} · leave in {notion.leaveInMinutes} min · {walkingRoute ? `${Math.max(1, Math.ceil(walkingRoute.durationSeconds / 60))}-min walk` : "calculating walking route…"}</p>
            {notion.startsAt !== undefined && (
              <p className="mt-1 text-sm text-neutral-500">🕒 {new Date(notion.startsAt).toLocaleString()}</p>
            )}
            {notion.endsAt !== undefined && (
              <p className="mt-1 text-sm text-neutral-500">🏁 ends {new Date(notion.endsAt).toLocaleString()}</p>
            )}
            <p className="mt-1 text-sm text-neutral-500">
              {notion.state === "closed" ? "Closed" : `Open · ${notion.type}`}
              {notion.requiresApproval ? " · approval required" : ""}
              {notion.memberCap !== undefined ? ` · ${data.memberCount}/${notion.memberCap}` : ""}
            </p>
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
              <div className="mt-3 min-h-44 flex-1 space-y-2 rounded-xl bg-neutral-50 p-3">
                {messages.length === 0 && <p className="text-sm text-neutral-400">No messages yet.</p>}
                {messages.map((message) => <div key={message._id} className="text-sm"><span className="font-semibold">{message.user?.name ?? "someone"}: </span>{message.body}</div>)}
              </div>
              {!isClosed && <div className="mt-3 flex gap-2"><input value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => event.key === "Enter" && handleSend()} placeholder="Say something…" className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm" /><button onClick={handleSend} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Send</button></div>}
            </>
          ) : (
            <div className="mt-3 flex-1 overflow-y-auto pb-2">
              {activeTab === "invite" && <InvitePanel notionId={notionId} isOwner={isOwner} />}
              {activeTab === "connect" && <ConnectionsPanel notionId={notionId} isOwner={isOwner} />}
              {activeTab === "checkin" && <CheckInPanel notionId={notionId} userId={currentUserId} closed={isClosed} />}
              {activeTab === "vote" && <VotingPanel notionId={notionId} location={toolsLocation} />}
              {activeTab === "schedule" && <SchedulingPanel notionId={notionId} userId={currentUserId} />}
              {activeTab === "split" && <BillSplitPanel notionId={notionId} />}
              {activeTab === "gear" && <EquipmentList notionId={notionId} userId={currentUserId} />}
              {activeTab === "trip" && <TripPlanner notionId={notionId} location={toolsLocation} />}
              {activeTab === "review" && <ReviewPanel notionId={notionId} />}
              {activeTab === "contacts" && <ContactSharePanel notionId={notionId} />}
            </div>
          )}

          <LeaveNotion
            notionId={notionId}
            isOwner={isOwner}
            members={members}
            currentUserId={currentUserId}
          />
          {isOwner && !isClosed && <button onClick={handleClose} className="mt-3 w-full rounded-lg border border-red-300 py-2 text-sm font-semibold text-red-600">Close this Notion</button>}
        </aside>
      )}
    </main>
  );
}
