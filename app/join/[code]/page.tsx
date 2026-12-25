"use client";

import { use, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { SafetyNote } from "@/components/SafetyNote";
import { clockTime } from "@/lib/clock";
import { errorText } from "@/lib/errorText";
import { moodById } from "@/lib/moods";

/**
 * The invite link's landing page (plan.md section 1, RALLY flow step 3).
 * The visitor is already signed in — AuthGate wraps every route — so this
 * page only has to explain what they are joining and take a password if the
 * owner set one.
 */
export default function JoinByInvite({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const router = useRouter();
  const preview = useQuery(api.notions.inviteePreview, { code });
  const joinByInvite = useMutation(api.notions.joinByInvite);
  const [password, setPassword] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (preview === undefined) {
    return <main className="flex h-dvh items-center justify-center text-neutral-500">Loading…</main>;
  }

  if (preview === null) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-lg font-semibold">This invite link doesn&apos;t work any more.</p>
        <p className="max-w-sm text-sm text-neutral-500">
          The owner may have replaced it. Ask them for a fresh link, or for the Notion&apos;s name
          and password.
        </p>
        <button
          onClick={() => router.push("/")}
          className="rounded-xl border border-neutral-300 px-5 py-2 font-semibold"
        >
          Back to map
        </button>
      </main>
    );
  }

  const mood = moodById(preview.mood);
  const closed = preview.state === "closed";
  // Someone already in the room can always go back to it, open or closed.
  const blocked = !preview.alreadyMember && (closed || preview.isFull || preview.joinRefusal !== null);

  async function handleJoin() {
    setJoining(true);
    setError(null);
    try {
      const result = await joinByInvite({
        code,
        password: password || undefined,
      });
      if (result.status === "joined") {
        router.push(`/notion/${result.notionId}`);
        return;
      }
      setError(result.message);
      setJoining(false);
    } catch (cause) {
      setError(errorText(cause, "Couldn’t join this Notion."));
      setJoining(false);
    }
  }

  return (
    <main className="flex h-dvh items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-5 shadow-xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">
          You&apos;re invited
        </p>
        <h1 className="mt-1 text-xl font-bold">
          {mood?.emoji} {preview.title}
        </h1>
        {preview.blurb && <p className="mt-1 text-neutral-600">{preview.blurb}</p>}

        <dl className="mt-3 space-y-1 text-sm text-neutral-500">
          <div>
            📍 {preview.placeName}
            {preview.placeAddress ? ` · ${preview.placeAddress}` : ""}
          </div>
          {preview.startsAt !== null && (
            <div>🕒 {clockTime(preview.startsAt)}</div>
          )}
          <div>
            👥 {preview.memberCount} in
            {preview.memberCap !== null ? ` of ${preview.memberCap}` : ""} · {preview.type}
          </div>
        </dl>

        {preview.alreadyMember && (
          <p className="mt-3 text-sm text-neutral-500">You&apos;re already in this one.</p>
        )}

        {preview.needsPassword && !preview.alreadyMember && (
          <div className="mt-3">
            <label htmlFor="invite-password" className="text-sm font-medium">
              This Notion has a password
            </label>
            <input
              id="invite-password"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && !blocked && handleJoin()}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          </div>
        )}

        {preview.hasStrangers && !blocked && !preview.alreadyMember && <SafetyNote />}
        {!closed && preview.joinRefusal && (
          <p className="mt-3 text-sm text-neutral-700">{preview.joinRefusal}</p>
        )}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        {closed && <p className="mt-3 text-sm text-neutral-500">This Notion has closed.</p>}
        {!closed && preview.isFull && !preview.alreadyMember && (
          <p className="mt-3 text-sm text-neutral-500">
            This Notion is full. Ask the owner to raise the cap.
          </p>
        )}

        <div className="mt-4 flex gap-2">
          <button
            onClick={handleJoin}
            disabled={joining || blocked}
            className="flex-1 rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
          >
            {preview.alreadyMember ? "Open the room" : joining ? "Joining…" : "JOIN"}
          </button>
          <button
            onClick={() => router.push("/")}
            className="rounded-xl border border-neutral-300 px-4 py-2 font-semibold"
          >
            Map
          </button>
        </div>
      </div>
    </main>
  );
}
