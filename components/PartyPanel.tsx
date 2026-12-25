"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { LobbyFigure } from "@/components/LobbyFigure";
import { listNames } from "@/components/RaiseHand";
import { useCurrentUser } from "@/lib/currentUser";
import { errorText } from "@/lib/errorText";
import { openToById } from "@/lib/lobby";
import { whenById } from "@/lib/when";

type Parties = FunctionReturnType<typeof api.parties.mine>;

/** Who is in your party, and which friends to ask in. */
export function PartyPanel({ parties }: { parties: Parties }) {
  const { userId } = useCurrentUser();
  const friends = useQuery(api.friends.list)?.friends;
  const invite = useMutation(api.parties.invite);
  const uninvite = useMutation(api.parties.uninvite);
  const leave = useMutation(api.parties.leave);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleAsk(friendId: Id<"users">, name: string) {
    const [{ outcome }] = await invite({ userIds: [friendId] });
    if (outcome === "not_allowed") {
      setError(`${name} can’t join: a party is only open to friends of everyone in it.`);
    }
    if (outcome === "full") setError("Your party is full.");
    if (outcome === "already_invited") setError(`${name} already answered this one.`);
  }

  const { party } = parties;
  const together = new Set([...(party?.people ?? []), ...(party?.waiting ?? [])].map((p) => p._id));
  const askable = friends?.filter((friend) => !together.has(friend._id));
  const button = "shrink-0 rounded-xl px-3 py-1.5 text-sm font-semibold disabled:opacity-50";

  return (
    <div className="space-y-4">
      <p className="text-sm text-neutral-600">
        Go in with friends. One raised hand covers all of you, any of you can change it, and others
        see you as a group. You each still answer invites for yourself.
      </p>

      {party && (
        <div className="rounded-2xl bg-violet-50 p-3">
          <ul className="flex flex-wrap gap-3">
            {party.people.map((person) => (
              <li key={person._id} className="text-center text-sm font-semibold">
                <LobbyFigure seed={person.avatarSeed || person._id} handUp={false} className="h-16 w-12" />
                {person._id === userId ? "You" : person.name}
              </li>
            ))}
          </ul>
          {party.waiting.map((person) => (
            <p key={person._id} className="mt-2 flex items-center justify-between gap-2 text-sm">
              <span>Waiting for {person.name}…</span>
              <button
                disabled={busy}
                onClick={() => run(() => uninvite({ userId: person._id }))}
                className="px-2 py-1 font-semibold text-violet-800 underline"
              >
                Take back
              </button>
            </p>
          ))}
          <button
            disabled={busy}
            onClick={() => run(() => leave())}
            className="mt-3 w-full rounded-xl border border-violet-300 bg-white py-2 text-sm font-semibold text-violet-900 disabled:opacity-50"
          >
            Leave the party
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div>
        <p className="font-semibold">Ask a friend in</p>
        {friends === undefined && <p className="mt-1 text-sm text-neutral-500">Loading…</p>}
        {askable?.length === 0 && (
          <p className="mt-1 text-sm text-neutral-500">
            {friends!.length === 0 ? "You have no friends on Rally yet." : "Everyone is in or asked."}{" "}
            <Link href="/friends" className="font-semibold text-blue-700 underline">
              Add a friend
            </Link>
          </p>
        )}
        <ul className="mt-1 divide-y divide-neutral-100">
          {askable?.map((friend) => (
            <li key={friend._id} className="flex items-center justify-between gap-3 py-2">
              <span className="truncate font-medium">{friend.name}</span>
              <button
                disabled={busy}
                onClick={() => run(() => handleAsk(friend._id, friend.name))}
                className={`${button} bg-violet-600 text-white`}
              >
                Ask in
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** A friend at your elbow: "come in with us?" */
export function PartyInvite({ invite }: { invite: Parties["invites"][number] }) {
  const respond = useMutation(api.parties.respond);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(yes: boolean) {
    setBusy(true);
    setError(null);
    try {
      await respond({ partyId: invite.partyId, yes });
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  }

  const names = listNames(invite.people.map((person) => person.name));
  return (
    <li className="rounded-xl border border-violet-200 bg-white p-3 text-neutral-900">
      <p className="font-semibold">🎈 Go in with {names}?</p>
      <p className="mt-1 text-sm text-neutral-600">
        {invite.hand
          ? `Their hand is up for ${whenById(invite.hand.when)!.label.toLowerCase()}, open to ${openToById(invite.hand.openTo)!.short}. If you say yes, yours goes up with it.`
          : "You’ll share one raised hand, and any of you can raise it."}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <button
          onClick={() => answer(true)}
          disabled={busy}
          className="flex-1 rounded-xl bg-violet-600 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Join the party
        </button>
        <button
          onClick={() => answer(false)}
          disabled={busy}
          className="flex-1 rounded-xl border border-neutral-300 py-2 text-sm font-semibold disabled:opacity-50"
        >
          Not now
        </button>
      </div>
    </li>
  );
}
