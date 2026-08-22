"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface CheckInPanelProps {
  notionId: Id<"notions">;
  /** Only to label your own row "(you)" — the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** Closed Notions are settled: no more check-ins, only the record. */
  closed: boolean;
}

type CheckInState = "pending" | "arrived" | "unverified" | "no_show";

const STATE_LABEL: Record<CheckInState, string> = {
  pending: "not checked in yet",
  arrived: "checked in",
  unverified: "here, location not shared",
  no_show: "no-show",
};

const STATE_STYLE: Record<CheckInState, string> = {
  pending: "text-neutral-500",
  arrived: "font-semibold text-green-700",
  unverified: "text-amber-700",
  no_show: "font-semibold text-red-600",
};

function formatDistance(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;
}

export function CheckInPanel({ notionId, userId, closed }: CheckInPanelProps) {
  const rows = useQuery(api.checkins.listForNotion, { notionId });
  const fence = useQuery(api.checkins.geofence, { notionId });
  const checkIn = useMutation(api.checkins.checkIn);
  const declineLocation = useMutation(api.checkins.declineLocation);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const mine = rows?.find((row) => row.userId === userId);
  const myState = (mine?.state ?? "pending") as CheckInState;

  // The one and only location read in the check-in system: a single
  // getCurrentPosition, fired by this button press. There is no watchPosition
  // anywhere in Rally, by decision (plan.md section 5).
  async function handleCheckIn() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setMessage("This browser can't share a location.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000,
        });
      });
      const result = await checkIn({
        notionId,
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      });
      setMessage(
        result.ok
          ? "You're checked in."
          : `Still ${formatDistance(result.distanceMeters)} away — get within ${formatDistance(result.radiusMeters)} of the place and try again.`,
      );
    } catch {
      setMessage("Couldn't read your location. You can mark yourself here without it instead.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDecline() {
    setBusy(true);
    try {
      await declineLocation({ notionId });
      setMessage("Marked as here, without location proof.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4">
      <h2 className="text-lg font-bold">Check in</h2>
      <p className="mt-1 text-xs text-neutral-500">
        {fence
          ? `One tap when you get to ${fence.placeName}. Rally reads your location once, checks you're within ${formatDistance(fence.radiusMeters)}, and stores only that distance — never your coordinates, and never in the background.`
          : "Loading…"}
      </p>

      {!closed && myState !== "arrived" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={handleCheckIn}
            disabled={busy}
            className="rounded-xl bg-green-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Checking…" : "📍 I'm here"}
          </button>
          {myState !== "unverified" && (
            <button
              onClick={handleDecline}
              disabled={busy}
              className="rounded-xl border border-neutral-300 px-3 py-2 text-sm font-semibold text-neutral-700 disabled:opacity-50"
            >
              Can&apos;t share location
            </button>
          )}
        </div>
      )}

      {myState === "arrived" && (
        <p className="mt-3 text-sm font-semibold text-green-700">
          ✅ You&apos;re checked in
          {mine?.distanceMeters !== undefined && ` — ${formatDistance(mine.distanceMeters)} from the place`}.
        </p>
      )}
      {closed && myState === "no_show" && (
        <p className="mt-3 text-sm text-red-600">
          You were marked a no-show when this Notion closed. It stays on your record; it doesn&apos;t block you from joining anything.
        </p>
      )}
      {message && <p className="mt-2 text-xs text-neutral-600">{message}</p>}

      <ul className="mt-4 space-y-1">
        {rows === undefined && <li className="text-sm text-neutral-500">Loading…</li>}
        {rows?.map((row) => {
          const state = row.state as CheckInState;
          return (
            <li key={row._id} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate">
                {row.user?.name ?? "someone"}
                {row.userId === userId && " (you)"}
              </span>
              <span className={`shrink-0 text-xs ${STATE_STYLE[state]}`}>{STATE_LABEL[state]}</span>
            </li>
          );
        })}
      </ul>

      {!closed && (
        <p className="mt-3 text-xs text-neutral-400">
          Anyone still unchecked when the owner closes this Notion is recorded as a no-show.
        </p>
      )}
    </div>
  );
}
