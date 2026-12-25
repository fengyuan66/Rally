"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { SafehandCard } from "@/components/SafehandCard";
import { SafehandForm } from "@/components/SafehandForm";
import { SafehandLimits } from "@/components/SafehandLimits";

/** Shows this feature in the Notion room (app/notion/[id]/page.tsx). */
export const READY: boolean = true;

export interface SafehandPanelProps {
  notionId: Id<"notions">;
  /** The signed-in user, for labelling only: the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** For showing the right controls only: the server is the real gate. */
  isOwner: boolean;
  /** The Notion is over. */
  closed: boolean;
}

/** The caller's own safehands for this Notion. Nobody else in the room sees them. */
export function SafehandPanel({ notionId, closed }: SafehandPanelProps) {
  const rows = useQuery(api.safehand.mine, { notionId });
  const notion = useQuery(api.notions.get, { notionId })?.notion;
  const [adding, setAdding] = useState(false);
  if (!rows || (closed && rows.length === 0)) return null;

  return (
    <section className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <div>
        <h2 className="text-lg font-bold">Safehand</h2>
        <p className="mt-1 text-sm text-neutral-600">
          An alarm you set for yourself. If you don’t respond in time, a friend you chose is told.
          Nobody else in this Notion can see it.
        </p>
      </div>
      {rows.map((row) => (
        <SafehandCard key={row._id} row={row} />
      ))}
      {adding && notion ? (
        <>
          <SafehandLimits />
          <SafehandForm notion={notion} onDone={() => setAdding(false)} />
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {!closed && (
            <button
              onClick={() => setAdding(true)}
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-semibold"
            >
              Set one up
            </button>
          )}
          <Link href="/safehand" className="text-sm text-neutral-600 underline">
            All your safehands
          </Link>
        </div>
      )}
    </section>
  );
}
