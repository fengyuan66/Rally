"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { MOODS, MoodId } from "@/lib/moods";
import { publicNotionLockReason } from "@/lib/idCheck";
import { IdCheckPanel } from "./IdCheckPanel";

interface CreateNotionPanelProps {
  userId: Id<"users">;
  location: { lat: number; lng: number } | null;
}

type NotionType = "public" | "private";

// The RALLY flow from plan.md section 1 -- a user builds a Notion by hand.
// The Public option is gated on the ID check (plan.md 3.5); the real gate is
// server-side in convex/notions.ts, and this panel exists so the user learns
// why the option is locked and how to unlock it before they hit that error.
export function CreateNotionPanel({ userId, location }: CreateNotionPanelProps) {
  const router = useRouter();
  const createNotion = useMutation(api.notions.create);
  const idCheck = useQuery(api.idCheck.status, { userId });

  const [type, setType] = useState<NotionType>("private");
  const [title, setTitle] = useState("");
  const [blurb, setBlurb] = useState("");
  const [placeName, setPlaceName] = useState("");
  const [mood, setMood] = useState<MoodId>("surprise");
  const [leaveInMinutes, setLeaveInMinutes] = useState(15);
  const [showIdCheck, setShowIdCheck] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lockReason = idCheck ? publicNotionLockReason(idCheck.status) : null;
  const publicLocked = !idCheck || lockReason !== null;
  const effectiveType: NotionType = type === "public" && publicLocked ? "private" : type;

  async function handleCreate() {
    if (!location || !title.trim() || !placeName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const notionId = await createNotion({
        title: title.trim(),
        blurb: blurb.trim(),
        mood,
        placeName: placeName.trim(),
        lat: location.lat,
        lng: location.lng,
        leaveInMinutes,
        walkMinutes: Math.max(1, Math.round(leaveInMinutes / 3)),
        type: effectiveType,
        origin: "user",
        createdBy: userId,
        invitedUserIds: [],
      });
      router.push(`/notion/${notionId}`);
    } catch (e) {
      // Includes the server-side ID gate, if the client-side copy of the rule
      // is ever out of step with it.
      setError(e instanceof Error ? e.message : "Could not create this Notion.");
      setCreating(false);
    }
  }

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="font-semibold">Start something yourself</p>

      <div className="mt-3 space-y-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="what's the plan?"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={placeName}
          onChange={(e) => setPlaceName(e.target.value)}
          placeholder="where?"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={blurb}
          onChange={(e) => setBlurb(e.target.value)}
          placeholder="one line about it (optional)"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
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

      <label className="mt-3 block text-xs font-semibold text-neutral-600">
        Leaving in {leaveInMinutes} min
        <input
          type="range"
          min={5}
          max={60}
          step={5}
          value={leaveInMinutes}
          onChange={(e) => setLeaveInMinutes(Number(e.target.value))}
          className="mt-1 w-full accent-blue-600"
        />
      </label>

      <fieldset className="mt-3 border-t border-neutral-100 pt-3">
        <legend className="text-xs font-semibold text-neutral-600">Who can join</legend>
        <div className="mt-2 flex gap-2">
          <button
            onClick={() => setType("private")}
            className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${
              effectiveType === "private" ? "border-blue-600 bg-blue-50" : "border-neutral-300"
            }`}
          >
            🔒 Private
          </button>
          <button
            onClick={() => {
              setType("public");
              if (publicLocked) setShowIdCheck(true);
            }}
            aria-disabled={publicLocked}
            title={lockReason ?? undefined}
            className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${
              effectiveType === "public"
                ? "border-blue-600 bg-blue-50"
                : publicLocked
                  ? "border-neutral-200 text-neutral-400"
                  : "border-neutral-300"
            }`}
          >
            {publicLocked ? "🔐" : "🌍"} Public
          </button>
        </div>

        {publicLocked && (
          <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2">
            <p className="text-xs text-amber-900">
              {idCheck ? lockReason : "Checking your ID status…"}
            </p>
            {idCheck && (
              <button
                onClick={() => setShowIdCheck((v) => !v)}
                className="mt-1 text-xs font-semibold text-amber-900 underline"
              >
                {showIdCheck
                  ? "Hide the ID check"
                  : idCheck.status === "rejected"
                    ? "Try the ID check again"
                    : idCheck.status === "pending"
                      ? "See my ID check"
                      : "Verify my ID to unlock this"}
              </button>
            )}
          </div>
        )}

        {showIdCheck && publicLocked && (
          <div className="mt-2 rounded-lg border border-neutral-200 p-3">
            <IdCheckPanel
              userId={userId}
              reason="Public Notions are open to anyone nearby, so Rally checks your ID first. You only do this once."
              onVerified={() => {
                setShowIdCheck(false);
                setType("public");
              }}
            />
          </div>
        )}
      </fieldset>

      <button
        onClick={handleCreate}
        disabled={!location || !title.trim() || !placeName.trim() || creating}
        className="mt-3 w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
      >
        {creating ? "Creating…" : effectiveType === "public" ? "Create Public Notion" : "Create Private Notion"}
      </button>
      {!location && (
        <p className="mt-1 text-xs text-neutral-500">Waiting for your location…</p>
      )}
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
