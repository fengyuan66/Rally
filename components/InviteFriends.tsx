"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { errorText } from "@/lib/errorText";

const STANDING = {
  in: "They’re in",
  pending: "Invited",
  declined: "Said no",
  accepted: "Left",
  withdrawn: "Invite ended",
} as const;

/** Invite friends inside Rally. They are only in once they say yes. */
export function InviteFriends({ notionId }: { notionId: Id<"notions"> }) {
  const friends = useQuery(api.invites.friendsFor, { notionId });
  const send = useMutation(api.invites.send);
  const [busyId, setBusyId] = useState<Id<"users"> | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleInvite(userId: Id<"users">, name: string) {
    setBusyId(userId);
    setError(null);
    try {
      const [{ outcome }] = await send({ notionId, toUserIds: [userId] });
      if (outcome === "not_allowed") {
        // Deliberately the same words whatever the reason (convex/access.ts).
        setError(`${name} can’t be invited: this plan is only open to friends of everyone in it.`);
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="rounded-xl border border-neutral-200 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        Invite friends
      </p>
      {friends === undefined && <p className="mt-1 text-sm text-neutral-500">Loading…</p>}
      {friends?.length === 0 && (
        <p className="mt-1 text-sm text-neutral-500">
          No friends on Rally yet. Add some from the Friends button on the map.
        </p>
      )}
      <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
        {friends?.map(({ user, standing }) => (
          <li key={user._id} className="flex items-center justify-between gap-2 py-0.5">
            <span className="truncate text-sm">{user.name}</span>
            {standing ? (
              <span className="shrink-0 text-xs text-neutral-500">{STANDING[standing]}</span>
            ) : (
              <button
                onClick={() => handleInvite(user._id, user.name)}
                disabled={busyId !== null}
                className="shrink-0 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
              >
                {busyId === user._id ? "Inviting…" : "Invite"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
