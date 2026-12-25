"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { AlertsSettings } from "@/components/AlertsSettings";
import { SafehandCard } from "@/components/SafehandCard";
import { SafehandContact } from "@/components/SafehandContact";
import { SafehandForm } from "@/components/SafehandForm";
import { SafehandLimits } from "@/components/SafehandLimits";
import { clockTime } from "@/lib/clock";

/** Safehand on its own, with or without a Notion. Reached from the profile. */
export default function SafehandPage() {
  const rows = useQuery(api.safehand.mine, {});
  const log = useQuery(api.safehand.log);
  const [adding, setAdding] = useState(false);
  // A safehand that is ready to turn on shows the same settings itself.
  const shownInCard = rows?.some(
    (row) =>
      row.contactState === "agreed" && !["armed", "asking", "set_off"].includes(row.state),
  );

  return (
    <main className="min-h-dvh bg-neutral-100 p-4">
      <div className="mx-auto max-w-md space-y-4">
        <Link href="/" className="text-sm text-neutral-600">
          ← map
        </Link>
        <header>
          <h1 className="text-2xl font-bold">Safehand</h1>
          <p className="mt-1 text-sm text-neutral-700">
            An alarm you set for yourself, for a hike or a late walk home. If you don’t respond in
            time, a friend you chose is told.
          </p>
        </header>

        <SafehandContact />
        <SafehandLimits />

        {rows === undefined && <p className="text-sm text-neutral-600">Loading…</p>}
        {rows?.map((row) => <SafehandCard key={row._id} row={row} showPlan />)}

        {adding ? (
          <section className="rounded-2xl border border-neutral-200 bg-white p-4">
            <h2 className="mb-3 font-bold">New safehand</h2>
            <SafehandForm onDone={() => setAdding(false)} />
          </section>
        ) : (
          <button
            onClick={() => setAdding(true)}
            className="w-full rounded-xl bg-blue-600 py-2.5 font-semibold text-white"
          >
            Set up a safehand
          </button>
        )}

        {!shownInCard && (
          <section className="rounded-2xl border border-neutral-200 bg-white p-4">
            <AlertsSettings />
          </section>
        )}

        {log && log.length > 0 && (
          <section className="rounded-2xl border border-neutral-200 bg-white p-4">
            <h2 className="font-bold">What happened before</h2>
            <ul className="mt-1 divide-y divide-neutral-100 text-sm">
              {log.map((row) => (
                <li key={row._id}>
                  <Link href={`/safehand/incident/${row._id}`} className="block py-2 hover:underline">
                    {row.isMine
                      ? `Yours went off, and ${row.otherName} was sent it`
                      : `${row.otherName}’s went off, and you were sent it`}
                    <span className="block text-xs text-neutral-600">
                      {clockTime(row.setOffAt)} · {row.level} ·{" "}
                      {row.resolvedAt ? "they’re fine" : row.contactSeenAt ? "seen, still open" : "not seen yet"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
