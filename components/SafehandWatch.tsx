"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useCurrentUser } from "@/lib/currentUser";
import { errorText } from "@/lib/errorText";
import { setOffText } from "@/lib/safehand";
import { useKeepAlertsFresh } from "@/lib/useAlerts";
import { clockTime, countdown, useNow } from "@/lib/clock";

function AreYouOkay(props: { _id: Id<"safehands">; askUntil: number; contactName: string }) {
  const { _id: safehandId, askUntil, contactName } = props;
  const now = useNow();
  const { isWebSocketConnected } = useConvexConnectionState();
  const imSafe = useMutation(api.safehand.imSafe);
  const extend = useMutation(api.safehand.extend);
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

  return (
    <div
      role="alertdialog"
      aria-labelledby="are-you-okay"
      className="w-full max-w-sm rounded-2xl bg-white p-5 text-center shadow-2xl"
    >
      <h2 id="are-you-okay" className="text-2xl font-bold">
        Are you okay?
      </h2>
      <p className="mt-2 text-4xl font-bold tabular-nums">{countdown(askUntil - now)}</p>
      <p className="mt-1 text-sm text-neutral-700">
        If you don’t answer by {clockTime(askUntil, now)}, {contactName} is told.
      </p>
      {!isWebSocketConnected && (
        <p role="alert" className="mt-2 rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white">
          You’re offline, so Rally can’t hear your answer yet.
        </p>
      )}
      <button
        autoFocus
        disabled={busy}
        onClick={() => run(() => imSafe({ safehandId }))}
        className="mt-4 w-full rounded-xl bg-blue-600 py-3 text-lg font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Telling Rally…" : "I’m safe"}
      </button>
      <button
        disabled={busy}
        onClick={() => run(() => extend({ safehandId, dueAt: Date.now() + 30 * 60_000 }))}
        className="mt-2 w-full rounded-xl border border-neutral-300 py-2.5 font-semibold disabled:opacity-50"
      >
        I need 30 more minutes
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * On every page: asks "Are you okay?" when a safehand's time is up, and tells a
 * contact that one went off. Also keeps this browser's alerts working.
 */
export function SafehandWatch() {
  const { userId } = useCurrentUser();
  useKeepAlertsFresh(userId);
  const attention = useQuery(api.safehand.attention, userId ? {} : "skip");
  const pathname = usePathname();
  if (!attention) return null;
  const [first] = attention.asking;
  // The page it leads to says all of it already.
  const unseen = attention.unseen.filter((row) => pathname !== `/safehand/incident/${row._id}`);
  return (
    <>
      {unseen.length > 0 && (
        <div role="alert" className="fixed inset-x-0 top-0 z-[90] space-y-px shadow-xl">
          {unseen.map((incident) => (
            <Link
              key={incident._id}
              href={`/safehand/incident/${incident._id}`}
              className={`block px-4 py-3 text-center text-sm font-semibold ${incident.level === "distress" ? "bg-red-600 text-white" : "bg-amber-300 text-amber-950"}`}
            >
              {setOffText(incident.level, incident.name)} <span className="underline">Open</span>
            </Link>
          ))}
        </div>
      )}
      {first && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <AreYouOkay key={first._id} {...first} />
        </div>
      )}
    </>
  );
}
