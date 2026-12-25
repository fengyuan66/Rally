"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { primary, SupervisedControls, useAct } from "@/components/SupervisionView";

/**
 * Turns this feature on in the Notion room (app/notion/[id]/page.tsx). While
 * it is false the room shows nothing at all, so the job that builds the
 * feature only has to edit this file.
 */
export const READY: boolean = true;

export interface SupervisionPanelProps {
  notionId: Id<"notions">;
  /** The signed-in user, for labelling only: the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** For showing the right controls only: the server is the real gate. */
  isOwner: boolean;
  /** The Notion is over. */
  closed: boolean;
}

/** Pick a friend to follow along while you are out, and report to them. */
export function SupervisionPanel({ notionId, closed }: SupervisionPanelProps) {
  const mine = useQuery(api.supervision.mine, { notionId });
  const over = !mine || mine.state === "declined" || mine.state === "ended";

  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Supervision</h2>
      <p className="mt-1 text-sm text-neutral-600">
        A friend you trust follows your plan while you’re out, and hears from you along the way.
      </p>
      <div className="mt-3 space-y-4">
        {mine === undefined && <p className="text-sm text-neutral-500">Loading…</p>}
        {mine && <SupervisedControls key={mine._id} view={mine} />}
        {mine !== undefined && over && !closed && <AskFriend notionId={notionId} />}
        {mine === null && closed && (
          <p className="text-sm text-neutral-500">This plan is over.</p>
        )}
      </div>
    </section>
  );
}

function AskFriend({ notionId }: { notionId: Id<"notions"> }) {
  const friends = useQuery(api.friends.list)?.friends;
  const ask = useMutation(api.supervision.ask);
  const { busy, act, problem } = useAct();
  const [chosen, setChosen] = useState("");

  if (friends?.length === 0) {
    return (
      <p className="text-sm text-neutral-600">
        You can only ask a friend.{" "}
        <Link href="/friends" className="font-semibold text-blue-700 underline">
          Add one first
        </Link>
        .
      </p>
    );
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void act(() => ask({ notionId, supervisorId: chosen as Id<"users"> }));
      }}
    >
      <label className="block text-sm font-medium">
        Who should follow along?
        <select
          required
          value={chosen}
          onChange={(event) => setChosen(event.target.value)}
          className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm"
        >
          <option value="">Choose a friend</option>
          {friends?.map((friend) => (
            <option key={friend._id} value={friend._id}>
              {friend.name}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={busy || !chosen} className={primary}>
        Ask them
      </button>
      <p className="text-xs text-neutral-500">
        They don’t have to be in this plan. Nothing is shared until they say yes and you start it.
      </p>
      {problem}
    </form>
  );
}
