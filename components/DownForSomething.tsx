"use client";

import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { MOODS, MoodId } from "@/lib/moods";
import { useCurrentUser } from "@/lib/currentUser";
import { NotionCard } from "./NotionCard";

interface DownForSomethingProps {
  location: { lat: number; lng: number } | null;
  radiusMeters: number;
}

export function DownForSomething({ location, radiusMeters }: DownForSomethingProps) {
  const router = useRouter();
  // Only to hide yourself from the member list — the server takes the caller
  // from ctx.auth, so nothing below sends an id.
  const { userId } = useCurrentUser();
  const broadcast = useMutation(api.statuses.broadcast);
  const buildNotion = useAction(api.ai.buildNotion);
  const join = useMutation(api.notions.join);

  const [isDown, setIsDown] = useState(false);
  const [mood, setMood] = useState<MoodId>("surprise");
  const [freeText, setFreeText] = useState("");
  const [phase, setPhase] = useState<"idle" | "assembling" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [notionId, setNotionId] = useState<Id<"notions"> | null>(null);
  const [joining, setJoining] = useState(false);

  const built = useQuery(api.notions.get, notionId ? { notionId } : "skip");

  async function handleFindPeople() {
    if (!location) return;
    setPhase("assembling");
    setError(null);
    try {
      await broadcast({ mood, freeText, lat: location.lat, lng: location.lng, radiusMeters });
      const id = await buildNotion({ mood, freeText, lat: location.lat, lng: location.lng, radiusMeters });
      setNotionId(id);
      setPhase("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setPhase("error");
    }
  }

  async function handleJoin() {
    if (!notionId) return;
    setJoining(true);
    await join({ notionId });
    router.push(`/notion/${notionId}`);
  }

  if (built) {
    return (
      <NotionCard
        title={built.notion.title}
        blurb={built.notion.blurb}
        placeName={built.notion.placeName}
        memberNames={built.members.filter((m) => m.userId !== userId).map((m) => m.user?.name ?? "someone")}
        leaveInMinutes={built.notion.leaveInMinutes}
        walkMinutes={built.notion.walkMinutes}
        sponsorName={built.notion.sponsor?.businessName ?? null}
        invitedCount={built.pendingInviteCount}
        onJoin={handleJoin}
        joining={joining}
      />
    );
  }

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <label className="flex items-center justify-between">
        <span className="font-semibold">I&apos;m down for something.</span>
        <input
          type="checkbox"
          checked={isDown}
          onChange={(e) => setIsDown(e.target.checked)}
          className="h-5 w-5"
        />
      </label>

      {isDown && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            {MOODS.map((m) => (
              <button
                key={m.id}
                onClick={() => setMood(m.id)}
                className={`rounded-full border px-3 py-1 text-sm ${
                  mood === m.id ? "border-blue-600 bg-blue-50" : "border-neutral-300"
                }`}
              >
                {m.emoji} {m.label}
              </button>
            ))}
          </div>
          <input
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            placeholder="anything specific? (optional)"
            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
          <button
            onClick={handleFindPeople}
            disabled={!location || phase === "assembling"}
            className="w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
          >
            {phase === "assembling" ? "Assembling a plan…" : "Find my people"}
          </button>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
