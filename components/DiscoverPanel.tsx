"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { SafetyNote } from "@/components/SafetyNote";
import { errorText } from "@/lib/errorText";
import { MOODS, MoodId } from "@/lib/moods";

interface DiscoverPanelProps {
  location: { lat: number; lng: number } | null;
  radiusMeters: number;
}

export function DiscoverPanel({ location, radiusMeters }: DiscoverPanelProps) {
  const router = useRouter();
  const join = useMutation(api.notions.join);

  const [activeMoods, setActiveMoods] = useState<Set<MoodId>>(new Set());
  const [joiningId, setJoiningId] = useState<Id<"notions"> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openNotions = useQuery(
    api.notions.open,
    location ? { lat: location.lat, lng: location.lng, radiusMeters } : "skip",
  );
  const myNotions = useQuery(api.notions.mine);
  const joinedNotionIds = new Set((myNotions ?? []).map(({ notion }) => notion._id));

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
    setError(null);
    try {
      await join({ notionId });
      router.push(`/notion/${notionId}`);
    } catch (cause) {
      setError(errorText(cause));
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
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        {location && notions.length === 0 && (
          <p className="text-sm text-neutral-500">No open Notions nearby right now.</p>
        )}
        {notions.map((n) => (
          <div key={n._id} className="rounded-xl border border-neutral-200 p-3">
            <p className="font-semibold">{n.title}</p>
            <p className="text-sm text-neutral-600">{n.blurb}</p>
            <p className="mt-1 text-xs text-neutral-500">
              {n.placeName} · select its map pin for walking directions
            </p>
            {n.hasStrangers && !joinedNotionIds.has(n._id) && <SafetyNote />}
            {joinedNotionIds.has(n._id) ? (
              <p className="mt-2 w-full rounded-xl bg-emerald-600/65 py-2 text-center font-semibold text-white">
                You&apos;re in!
              </p>
            ) : (
              <button
                onClick={() => handleJoin(n._id)}
                disabled={joiningId === n._id}
                className="mt-2 w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
              >
                {joiningId === n._id ? "Joining…" : "JOIN"}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
