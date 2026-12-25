"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useCurrentUser } from "@/lib/currentUser";
import { errorText } from "@/lib/errorText";
import { moodById } from "@/lib/moods";

/** Turns the robot's suggestion on when the Lobby is quiet. */
export const READY: boolean = true;

export interface LobbyRobotProps {
  /** Around where to look. The middle of the search, not anybody else's position. */
  location: { lat: number; lng: number };
  radiusMeters: number;
  /** The viewer's hand is up, so they are queueing rather than only looking. */
  handUp: boolean;
}

/** What a lobby robot suggests when nobody is around (convex/lobbyRobot.ts). */
export function LobbyRobot({ location, radiusMeters, handUp }: LobbyRobotProps) {
  const { userId } = useCurrentUser();
  const suggestion = useQuery(api.lobbyRobot.suggestion);
  const openPlans = useQuery(api.notions.open, {
    lat: location.lat,
    lng: location.lng,
    radiusMeters,
  });
  const askFriends = useMutation(api.lobbyRobot.askFriends);
  const [skipped, setSkipped] = useState<Set<Id<"users">>>(new Set());
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!suggestion) return null;
  const { friends, mood, robotsAwake } = suggestion;
  const toAsk = friends.filter((friend) => !friend.asked && !skipped.has(friend._id));
  const plansNearby = openPlans?.filter((plan) => plan.createdBy !== userId).length ?? 0;

  function toggle(id: Id<"users">) {
    setSkipped((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function handleAsk() {
    setAsking(true);
    setError(null);
    try {
      await askFriends({ userIds: toAsk.map((friend) => friend._id) });
    } catch (cause) {
      setError(errorText(cause));
    }
    setAsking(false);
  }

  return (
    <section
      aria-label="A robot’s suggestion"
      className="mt-4 rounded-2xl border border-violet-200 bg-violet-50 p-3 text-left"
    >
      <p className="text-sm font-semibold text-violet-900">
        <span aria-hidden="true">🤖 </span>
        {friends.length > 0
          ? mood
            ? `While it’s quiet, shall I ask friends about ${moodById(mood)?.emoji ?? ""} ${moodById(mood)?.label ?? "this"}?`
            : "While it’s quiet, shall I ask some friends?"
          : "While it’s quiet, bring a friend."}
      </p>

      {friends.length > 0 ? (
        <>
          <ul className="mt-2 space-y-1">
            {friends.map((friend) => (
              <li key={friend._id}>
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={friend.asked || !skipped.has(friend._id)}
                    disabled={friend.asked || asking}
                    onChange={() => toggle(friend._id)}
                    className="h-4 w-4 accent-violet-600"
                  />
                  <span className="min-w-0">
                    <span className="font-semibold">{friend.name}</span>
                    <span className="text-neutral-600">{whyThem(friend, mood !== null)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {toAsk.length > 0 && (
            <button
              onClick={handleAsk}
              disabled={asking}
              className="mt-2 w-full rounded-xl bg-violet-600 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {asking ? "Asking…" : toAsk.length === 1 ? `Ask ${toAsk[0].name}` : `Ask ${toAsk.length} friends`}
            </button>
          )}
        </>
      ) : (
        <p className="mt-1 text-sm text-neutral-700">
          Send someone your{" "}
          <Link href="/friends" className="font-semibold text-violet-800 underline">
            friend link
          </Link>
          , and next time I’ll know who to ask.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}

      {plansNearby > 0 && (
        <p className="mt-2 text-sm text-neutral-700">
          {plansNearby === 1 ? "There is also an open plan" : `There are also ${plansNearby} open plans`}{" "}
          nearby.{" "}
          <Link href="/" className="font-semibold text-violet-800 underline">
            See the map
          </Link>
        </p>
      )}
      {robotsAwake && (
        <p className="mt-2 text-xs text-neutral-600">
          {handUp
            ? "I’ll keep an eye out. When someone who fits turns up, I’ll suggest a plan to you both."
            : "Raise your hand and I’ll suggest a plan when someone who fits turns up."}
        </p>
      )}
    </section>
  );
}

function whyThem(
  friend: { asked: boolean; why: "hand_up" | "together" | null; times: number },
  sameMood: boolean,
): string {
  if (friend.asked) return " · asked";
  if (friend.why === "hand_up") return " · has a hand up too, further away";
  if (friend.why === "together") {
    const times = friend.times === 1 ? "once" : `${friend.times} times`;
    return sameMood ? ` · you did this together ${times}` : ` · you went out together ${times}`;
  }
  return "";
}
