"use client";

import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { MOODS, MoodId } from "@/lib/moods";
import { useCurrentUser } from "@/lib/currentUser";
import type { MeetingPlacePick } from "./RallyMap";

interface CreateNotionProps {
  location: { lat: number; lng: number } | null;
  meetingPlace: MeetingPlacePick | null;
  pickingMeetingPlace: boolean;
  onToggleMeetingPlacePicker: () => void;
}

/** Manual RALLY flow: create a user-made Notion, then enter its room. */
export function CreateNotion({ location, meetingPlace, pickingMeetingPlace, onToggleMeetingPlacePicker }: CreateNotionProps) {
  const router = useRouter();
  // The creator is the signed-in user: `notions.create` takes it from ctx.auth,
  // and this read is only to disable the Public option before the round trip.
  const { user } = useCurrentUser();
  const createNotion = useMutation(api.notions.create);
  const [title, setTitle] = useState("");
  const [blurb, setBlurb] = useState("");
  const [placeName, setPlaceName] = useState("");
  const [mood, setMood] = useState<MoodId>("surprise");
  const [type, setType] = useState<"private" | "public">("private");
  const [leaveInMinutes, setLeaveInMinutes] = useState(30);
  const [walkMinutes, setWalkMinutes] = useState(5);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canCreatePublic = user?.idVerified === true;

  useEffect(() => {
    if (meetingPlace) setPlaceName(meetingPlace.name);
  }, [meetingPlace]);

  async function handleCreate() {
    const meetingLocation = meetingPlace ?? location;
    if (!meetingLocation) {
      setError("Set your location on the map before creating a Notion.");
      return;
    }
    if (!title.trim()) {
      setError("Give your Notion a title.");
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const notionId = await createNotion({
        title: title.trim(),
        blurb: blurb.trim(),
        mood,
        placeName: placeName.trim() || "Meet at the map location",
        lat: meetingLocation.lat,
        lng: meetingLocation.lng,
        leaveInMinutes: Math.max(0, Math.round(leaveInMinutes) || 0),
        walkMinutes: Math.max(0, Math.round(walkMinutes) || 0),
        type,
        origin: "user",
        invitedUserIds: [],
      });
      router.push(`/notion/${notionId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t create the Notion.");
      setCreating(false);
    }
  }

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-semibold">Create a Notion</p>
        <span className="text-xs font-medium text-violet-700">RALLY flow</span>
      </div>
      <p className="mt-1 text-sm text-neutral-500">Set the activity, place, and visibility. You can organize the details in the room.</p>

      <div className="mt-3 space-y-3">
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What are you planning?" className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
        <textarea value={blurb} onChange={(event) => setBlurb(event.target.value)} placeholder="Add details for people who join" rows={3} className="w-full resize-none rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
        <div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="meeting-place" className="text-sm font-medium">Meeting place</label>
            <button type="button" onClick={onToggleMeetingPlacePicker} className={`rounded-lg border px-2 py-1 text-xs font-semibold ${pickingMeetingPlace ? "border-violet-600 bg-violet-50 text-violet-700" : "border-neutral-300 text-neutral-700"}`}>
              {pickingMeetingPlace ? "Cancel picker" : "Pick on map"}
            </button>
          </div>
          <input id="meeting-place" value={placeName} onChange={(event) => setPlaceName(event.target.value)} placeholder="Meeting place (optional)" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
          {pickingMeetingPlace ? (
            <p className="mt-1 text-xs font-medium text-violet-700">Click or Shift+click a place dot or any point on the map.</p>
          ) : meetingPlace ? (
            <p className="mt-1 text-xs text-neutral-500">Map point selected · {meetingPlace.lat.toFixed(4)}, {meetingPlace.lng.toFixed(4)}</p>
          ) : null}
        </div>

        <div>
          <p className="text-sm font-medium">What&apos;s the vibe?</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {MOODS.map((item) => <button key={item.id} onClick={() => setMood(item.id)} className={`rounded-full border px-2 py-1 text-xs ${mood === item.id ? "border-blue-600 bg-blue-50" : "border-neutral-300"}`}>{item.emoji} {item.label}</button>)}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="text-sm font-medium">Leave in<input type="number" min="0" value={leaveInMinutes} onChange={(event) => setLeaveInMinutes(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" /></label>
          <label className="text-sm font-medium">Walk time<input type="number" min="0" value={walkMinutes} onChange={(event) => setWalkMinutes(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" /></label>
        </div>
        <p className="-mt-2 text-xs text-neutral-500">Minutes</p>

        <div>
          <p className="text-sm font-medium">Visibility</p>
          <div className="mt-1 flex gap-2">
            <button onClick={() => setType("private")} className={`flex-1 rounded-lg border px-2 py-2 text-sm font-medium ${type === "private" ? "border-blue-600 bg-blue-50" : "border-neutral-300"}`}>Private</button>
            <button onClick={() => canCreatePublic && setType("public")} disabled={!canCreatePublic} className={`flex-1 rounded-lg border px-2 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${type === "public" ? "border-blue-600 bg-blue-50" : "border-neutral-300"}`}>Public</button>
          </div>
          {!canCreatePublic && <p className="mt-1 text-xs text-neutral-500">Public Notions require ID verification.</p>}
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <button onClick={handleCreate} disabled={creating || (!location && !meetingPlace)} className="w-full rounded-xl bg-violet-600 py-2 font-semibold text-white disabled:opacity-50">
          {creating ? "Creating…" : location || meetingPlace ? "Create Notion" : "Waiting for your location…"}
        </button>
      </div>
    </div>
  );
}
