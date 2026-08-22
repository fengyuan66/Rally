"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { useDevUser } from "@/lib/devUser";
import { DownForSomething } from "@/components/DownForSomething";
import { DiscoverPanel } from "@/components/DiscoverPanel";
import { ProfileEditor } from "@/components/ProfileEditor";
import type { NotionPin, StatusPin } from "@/components/RallyMap";

// MapLibre touches `window` at import time, so it can't run on the server.
const RallyMap = dynamic(() => import("@/components/RallyMap"), { ssr: false });

const VISIBLE_RADIUS_METERS = 3000;

export default function Home() {
  const router = useRouter();
  const { userId } = useDevUser();
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [mode, setMode] = useState<"down" | "discover">("down");
  const [showProfile, setShowProfile] = useState(false);

  const nearby = useQuery(
    api.statuses.nearby,
    location ? { lat: location.lat, lng: location.lng, radiusMeters: VISIBLE_RADIUS_METERS, excludeUserId: userId ?? undefined } : "skip",
  );
  const openNotions = useQuery(
    api.notions.open,
    location ? { lat: location.lat, lng: location.lng, radiusMeters: VISIBLE_RADIUS_METERS } : "skip",
  );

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

  return (
    <main className="relative h-dvh w-dvw overflow-hidden">
      <RallyMap
        statuses={statusPins}
        notions={notionPins}
        onLocate={(lat, lng) => setLocation({ lat, lng })}
        onNotionClick={(id) => router.push(`/notion/${id}`)}
      />
      <div className="pointer-events-none absolute inset-0 z-10 p-4 sm:p-6">
        {userId && (
          <div className="pointer-events-auto w-fit">
            <button
              onClick={() => setShowProfile((v) => !v)}
              className="rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-sm font-semibold shadow-xl"
            >
              👤 Profile
            </button>
            {showProfile && (
              <div className="mt-2 w-72">
                <ProfileEditor userId={userId} />
              </div>
            )}
          </div>
        )}
      </div>
      <div className="pointer-events-none absolute inset-0 z-10 flex items-end justify-center p-4 sm:items-center sm:justify-end sm:p-6">
        <div className="pointer-events-auto flex flex-col items-center gap-2 sm:items-end">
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
            </div>
          )}
          {userId && mode === "down" && <DownForSomething userId={userId} location={location} />}
          {userId && mode === "discover" && <DiscoverPanel userId={userId} location={location} />}
          {location && (
            <p className="pointer-events-none rounded-full bg-white/90 px-3 py-1 text-xs text-neutral-500 shadow">
              📍 {location.lat.toFixed(4)}, {location.lng.toFixed(4)} — click the map or drag the blue pin to move
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
