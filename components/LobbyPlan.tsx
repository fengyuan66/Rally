"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { CreateNotion } from "@/components/CreateNotion";
import { groupKey, LobbyGroup } from "@/components/LobbyRoom";
import { listNames } from "@/components/RaiseHand";
import { errorText } from "@/lib/errorText";
import { moodById } from "@/lib/moods";

interface LobbyPlanProps {
  location: { lat: number; lng: number };
  /** Who to ask, as they stood when the plan was started. May be nobody. */
  guests: LobbyGroup[];
  onAsked: () => void;
}

/** Make a Notion in the Lobby, or use one you are in, and invite the people picked. */
export function LobbyPlan({ location, guests, onAsked }: LobbyPlanProps) {
  const router = useRouter();
  const invite = useMutation(api.lobby.invite);
  const notions = useQuery(api.notions.mine);
  const [asked, setAsked] = useState<{
    notionId: Id<"notions">;
    title: string;
    sent: string[];
    missed: string[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameOf = new Map(guests.flatMap((group) => group.people.map((p) => [p._id, p.name])));

  async function handleInvite(notionId: Id<"notions">, title: string) {
    setBusy(true);
    setError(null);
    try {
      const results = await invite({
        notionId,
        userIds: guests.filter((group) => !group.partyId).map((group) => group.people[0]._id),
        partyIds: guests.flatMap((group) => group.partyId ?? []),
      });
      const sent = new Set(
        results.filter((row) => row.outcome !== "not_allowed").map((row) => row.userId),
      );
      const names = (ids: Id<"users">[]) => ids.map((id) => nameOf.get(id) ?? "someone");
      setAsked({
        notionId,
        title,
        sent: names([...sent]),
        missed: names([...nameOf.keys()].filter((id) => !sent.has(id))),
      });
      onAsked();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  if (asked) {
    return (
      <div>
        <p className="font-semibold">“{asked.title}” is live.</p>
        {asked.sent.length > 0 && (
          <p className="mt-1 text-neutral-700">
            You asked {listNames(asked.sent)}. They’re in once they say yes, and your inbox tells you
            when they do.
          </p>
        )}
        {asked.missed.length > 0 && (
          <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {listNames(asked.missed)} couldn’t be asked. Their hand may have just come down, or this
            plan isn’t open to them.
          </p>
        )}
        <button
          onClick={() => router.push(`/notion/${asked.notionId}`)}
          className="mt-4 w-full rounded-2xl bg-violet-600 py-3 font-bold text-white"
        >
          Open the room
        </button>
      </div>
    );
  }

  const open = notions?.filter(
    ({ notion }) =>
      notion.state !== "closed" && (notion.endsAt === undefined || notion.endsAt > Date.now()),
  );
  return (
    <div className="space-y-4">
      {guests.length > 0 && (
        <p className="rounded-xl bg-blue-50 px-3 py-2 text-sm text-blue-900">
          Going to{" "}
          {guests.map((group, i) => (
            <span key={groupKey(group)}>
              {i > 0 && " · "}
              <b>{listNames(group.people.map((person) => person.name))}</b>
              {group.partyId && " as a party"}
            </span>
          ))}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {guests.length > 0 && open && open.length > 0 && (
        <details className="rounded-2xl border border-neutral-200 p-3">
          <summary className="cursor-pointer font-semibold">
            Ask them to a plan you’re already in
          </summary>
          <ul className="mt-2 space-y-2">
            {open.map(({ notion }) => (
              <li key={notion._id} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{notion.title}</span>
                  <span className="block truncate text-xs text-neutral-500">{notion.placeName}</span>
                </span>
                <button
                  onClick={() => handleInvite(notion._id, notion.title)}
                  disabled={busy}
                  className="shrink-0 rounded-xl bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Ask
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <CreateNotion
        embedded
        startMood={guests.length > 0 ? moodById(guests[0].mood)?.id : undefined}
        location={location}
        submitLabel={guests.length > 0 ? "Create and ask them" : undefined}
        onCreated={guests.length > 0 ? handleInvite : undefined}
      />
    </div>
  );
}
