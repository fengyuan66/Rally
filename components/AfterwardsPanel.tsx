"use client";

import { ReactNode, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { LobbyFigure } from "@/components/LobbyFigure";
import { PartyInvite } from "@/components/PartyPanel";
import { listNames } from "@/components/RaiseHand";
import { errorText } from "@/lib/errorText";

/**
 * Turns this feature on in the Notion room (app/notion/[id]/page.tsx). While
 * it is false the room shows nothing at all, so the job that builds the
 * feature only has to edit this file.
 */
export const READY: boolean = true;

export interface AfterwardsPanelProps {
  notionId: Id<"notions">;
  /** The signed-in user, for labelling only: the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** For showing the right controls only: the server is the real gate. */
  isOwner: boolean;
  /** The Notion is over. */
  closed: boolean;
}

type Group = NonNullable<FunctionReturnType<typeof api.afterwards.group>>;
type Someone = Group["people"][number];

const small = "shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
const quiet = `${small} border border-neutral-300 bg-white`;

/** After a plan: keep the people you met, and go back into the Lobby with them. */
export function AfterwardsPanel({ notionId }: AfterwardsPanelProps) {
  const group = useQuery(api.afterwards.group, { notionId });
  if (group === undefined) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (group === null) {
    return (
      <p className="rounded-xl bg-neutral-50 p-3 text-sm text-neutral-500">
        This plan never happened, so there’s nobody to catch up with here.
      </p>
    );
  }
  // The same words whoever is or isn’t in the list, so it gives nobody away.
  if (group.people.length === 0) {
    return (
      <p className="rounded-xl bg-neutral-50 p-3 text-sm text-neutral-500">
        There’s nobody to add from this plan.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      <p className="text-sm text-neutral-600">
        {group.iCameAlong
          ? "Had a good time? Hold on to the people you liked, and go out together again."
          : "You didn’t check in for this one. If you did meet people, you can still add them."}
      </p>
      <StayInTouch group={group} />
      <GoAgain group={group} notionId={notionId} />
    </div>
  );
}

/** Runs one thing at a time, and keeps what went wrong for the person to read. */
function useAct() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function act(work: () => Promise<string | null | void>) {
    setBusy(true);
    setProblem(null);
    try {
      setProblem((await work()) ?? null);
    } catch (cause) {
      setProblem(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  const alert = problem && (
    <p role="alert" className="mt-2 text-sm text-red-600">
      {problem}
    </p>
  );
  return { busy, act, alert };
}

function StayInTouch({ group }: { group: Group }) {
  const request = useMutation(api.friends.request);
  const accept = useMutation(api.friends.accept);
  const decline = useMutation(api.friends.decline);
  const { busy, act, alert } = useAct();

  // Someone who never turned up is not pushed on anyone. An answer they are
  // waiting for, or a friendship, still belongs with the rest.
  const isHere = (one: Someone) => one.cameAlong || one.relation !== "none";
  const here = group.people.filter(isHere);
  const absent = group.people.filter((one) => !isHere(one));
  const addable = here.filter((one) => one.relation === "none");

  function answer({ user, relation, cameAlong }: Someone): ReactNode {
    if (relation === "friends") {
      return <span className="text-sm font-medium text-green-700">✓ Friends</span>;
    }
    if (relation === "sent") return <span className="text-sm text-neutral-500">Asked</span>;
    if (relation === "received") {
      return (
        <span className="flex gap-1.5">
          <button
            disabled={busy}
            onClick={() => act(async () => void (await accept({ userId: user._id })))}
            aria-label={`Accept ${user.name} as a friend`}
            className={`${small} bg-blue-600 text-white`}
          >
            Accept
          </button>
          <button
            disabled={busy}
            onClick={() => act(async () => void (await decline({ userId: user._id })))}
            aria-label={`Say no to ${user.name}`}
            className={quiet}
          >
            No
          </button>
        </span>
      );
    }
    return (
      <button
        disabled={busy}
        onClick={() => act(async () => void (await request({ userId: user._id })))}
        aria-label={`Add ${user.name} as a friend`}
        className={cameAlong && group.iCameAlong ? `${small} bg-blue-600 text-white` : quiet}
      >
        Add
      </button>
    );
  }

  const row = (one: Someone) => (
    <li key={one.user._id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2">
      <LobbyFigure seed={one.user.avatarSeed || one.user._id} handUp={false} className="h-12 w-9" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{one.user.name}</span>
        {one.relation === "received" ? (
          <span className="block text-xs text-blue-700">Wants to be friends</span>
        ) : (
          one.user.blurb && (
            <span className="block truncate text-xs text-neutral-500">{one.user.blurb}</span>
          )
        )}
      </span>
      {answer(one)}
    </li>
  );

  return (
    <section>
      <h2 className="font-bold">Stay in touch</h2>
      <ul className="mt-1 divide-y divide-neutral-100">{here.map(row)}</ul>
      {group.iCameAlong && addable.length > 1 && (
        <button
          disabled={busy}
          onClick={() =>
            act(async () => {
              for (const { user } of addable) await request({ userId: user._id });
            })
          }
          className="mt-2 w-full rounded-xl border border-blue-300 bg-blue-50 py-2 text-sm font-semibold text-blue-800 disabled:opacity-50"
        >
          {addable.length === 2 ? "Add both" : `Add all ${addable.length}`}
        </button>
      )}
      {alert}
      {addable.length > 0 && (
        <p className="mt-2 text-xs text-neutral-500">You’re friends once they say yes.</p>
      )}
      {absent.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-neutral-500">
            May not have been there ({absent.length})
          </summary>
          <ul className="divide-y divide-neutral-100">{absent.map(row)}</ul>
        </details>
      )}
    </section>
  );
}

function GoAgain({ group, notionId }: { group: Group; notionId: Id<"notions"> }) {
  const goBack = useMutation(api.afterwards.goBack);
  const parties = useQuery(api.parties.mine);
  const { busy, act, alert } = useAct();
  // Only what someone changed by hand. Everyone who came along starts ticked.
  const [changed, setChanged] = useState<Record<string, boolean>>({});

  const free = group.people.filter((one) => one.party === null);
  const isPicked = (one: Someone) =>
    changed[one.user._id] ?? (group.iCameAlong && one.cameAlong);
  const picked = free.filter(isPicked);
  const inParty = group.people.filter((one) => one.party === "in");
  const asked = group.people.filter((one) => one.party === "asked");
  const names = (some: Someone[]) => listNames(some.map((one) => one.user.name));

  // Someone from this plan may have asked first. Answer them before asking others.
  const here = new Set(group.people.map((one) => one.user._id));
  const invites = (parties?.invites ?? []).filter((invite) =>
    invite.people.some((person) => here.has(person._id)),
  );

  function handleAsk() {
    return act(async () => {
      const results = await goBack({ notionId, userIds: picked.map((one) => one.user._id) });
      const said = (outcome: string) =>
        picked.filter((one) =>
          results.some((r) => r.userId === one.user._id && r.outcome === outcome),
        );
      const full = said("full");
      if (full.length > 0) return `Your party is full, so ${names(full)} couldn’t be asked.`;
      const refused = said("not_allowed");
      if (refused.length === 0) return null;
      return `${names(refused)} can’t come along in this party.`;
    });
  }

  return (
    <section className="rounded-2xl bg-violet-50 p-3">
      <h2 className="font-bold text-violet-950">Go again, together</h2>
      <p className="mt-0.5 text-sm text-violet-900">
        Go back into the Lobby as a party and find your next plan. Everyone says yes for themselves.
      </p>

      {(inParty.length > 0 || asked.length > 0) && (
        <div role="status" className="mt-3 text-sm text-violet-950">
          {inParty.length > 0 && <p>🎈 In your party: {names(inParty)}</p>}
          {asked.length > 0 && <p>✉️ Asked: {names(asked)}</p>}
          <Link
            href="/lobby"
            className="mt-2 block rounded-xl bg-violet-600 py-2 text-center font-semibold text-white"
          >
            Go to the Lobby
          </Link>
        </div>
      )}

      {invites.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {invites.map((invite) => (
            <PartyInvite key={invite.partyId} invite={invite} />
          ))}
        </ul>
      ) : (
        free.length > 0 && (
          <fieldset className="mt-3">
            <legend className="text-xs font-semibold text-violet-900">Who’s coming?</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {free.map((one) => (
                <label
                  key={one.user._id}
                  className="flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-violet-300 bg-white px-3 py-1.5 text-sm font-medium has-[:checked]:border-violet-600 has-[:checked]:bg-violet-100"
                >
                  <input
                    type="checkbox"
                    checked={isPicked(one)}
                    onChange={(event) =>
                      setChanged({ ...changed, [one.user._id]: event.target.checked })
                    }
                    className="accent-violet-600"
                  />
                  <span className="truncate">{one.user.name}</span>
                </label>
              ))}
            </div>
            <button
              type="button"
              disabled={busy || picked.length === 0}
              onClick={handleAsk}
              className="mt-3 w-full rounded-xl bg-violet-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {picked.length === 0
                ? "Pick who to ask"
                : picked.length <= 2
                  ? `Ask ${names(picked)}`
                  : `Ask ${picked.length} people`}
            </button>
          </fieldset>
        )
      )}
      {alert}
    </section>
  );
}
