"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { MOODS, MoodId } from "@/lib/moods";

interface DiscoverPanelProps {
  userId: Id<"users">;
  location: { lat: number; lng: number } | null;
  radiusMeters?: number;
}

const DEFAULT_RADIUS_METERS = 3000;

export function DiscoverPanel({ userId, location, radiusMeters = DEFAULT_RADIUS_METERS }: DiscoverPanelProps) {
  const router = useRouter();
  const join = useMutation(api.notions.join);

  const [activeMoods, setActiveMoods] = useState<Set<MoodId>>(new Set());
  const [joiningId, setJoiningId] = useState<Id<"notions"> | null>(null);

  const openNotions = useQuery(
    api.notions.open,
    location ? { lat: location.lat, lng: location.lng, radiusMeters } : "skip",
  );

  const notions = (openNotions ?? []).filter(
    (n) => activeMoods.size === 0 || activeMoods.has(n.mood as MoodId),
  );

  function toggleMood(id: MoodId) {
    setActiveMoods((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleJoin(notionId: Id<"notions">) {
    setJoiningId(notionId);
    try {
      await join({ notionId, userId });
      router.push(`/notion/${notionId}`);
    } finally {
      setJoiningId(null);
    }
  }

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="font-semibold">Discover Notions nearby</p>

      <div className="mt-3 flex flex-wrap gap-2">
        {MOODS.map((m) => (
          <button
            key={m.id}
            onClick={() => toggleMood(m.id)}
            className={`rounded-full border px-3 py-1 text-sm ${
              activeMoods.has(m.id) ? "border-blue-600 bg-blue-50" : "border-neutral-300"
            }`}
          >
            {m.emoji} {m.label}
          </button>
        ))}
      </div>

      <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
        {!location && <p className="text-sm text-neutral-500">Waiting for your location…</p>}
        {location && notions.length === 0 && (
          <p className="text-sm text-neutral-500">No open Notions nearby right now.</p>
        )}
        {notions.map((n) => (
          <div key={n._id} className="rounded-xl border border-neutral-200 p-3">
            <p className="font-semibold">{n.title}</p>
            <p className="text-sm text-neutral-600">{n.blurb}</p>
            <p className="mt-1 text-xs text-neutral-500">
              {n.placeName} · {n.walkMinutes} min walk
            </p>
            <button
              onClick={() => handleJoin(n._id)}
              disabled={joiningId === n._id}
              className="mt-2 w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
            >
              {joiningId === n._id ? "Joining…" : "JOIN"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
