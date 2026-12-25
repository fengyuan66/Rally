"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { errorText } from "@/lib/errorText";

type Row = FunctionReturnType<typeof api.safehand.forContact>[number];

function ContactRow({ row }: { row: Row }) {
  const answer = useMutation(api.safehand.answer);
  const withdraw = useMutation(api.safehand.withdraw);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = row.person?.name ?? "Someone";

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
      setLeaving(false);
    }
  }
  const primary = "rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50";
  const secondary = "rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-semibold disabled:opacity-50";

  return (
    <li className="py-3 text-sm">
      {row.agreed ? (
        <>
          <p>
            You’re <b>{name}</b>’s contact ({row.level}).{" "}
            {row.isOn ? "It’s on right now, so keep your phone near." : "It’s not on right now."}
          </p>
          {leaving ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="w-full">
                {row.isOn
                  ? `${name}’s safehand is on. If you stop, it turns off and ${name} is told right away.`
                  : `${name} will be told that you’re no longer their contact.`}
              </span>
              <button
                disabled={busy}
                onClick={() => run(() => withdraw({ safehandId: row._id }))}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                Stop being their contact
              </button>
              <button disabled={busy} onClick={() => setLeaving(false)} className={secondary}>
                Stay
              </button>
            </div>
          ) : (
            <button onClick={() => setLeaving(true)} className="mt-1 text-xs text-neutral-600 underline">
              Stop being their contact
            </button>
          )}
        </>
      ) : (
        <>
          <p>
            <b>{name}</b> asks you to be their safehand contact ({row.level}).
          </p>
          <p className="mt-1 text-neutral-700">
            If you agree and {name} doesn’t respond in time, Rally sends you a message with what they
            chose to share.{" "}
            {row.level === "distress"
              ? `You’d try to reach ${name}, and call emergency services if you think they’re in danger. Rally doesn’t call them.`
              : `You’d check that ${name} is okay.`}{" "}
            Only agree if you’re likely to see it. You can stop at any time.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              disabled={busy}
              onClick={() => run(() => answer({ safehandId: row._id, agree: true }))}
              className={primary}
            >
              I agree
            </button>
            <button
              disabled={busy}
              onClick={() => run(() => answer({ safehandId: row._id, agree: false }))}
              className={secondary}
            >
              No, sorry
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="mt-1 text-red-600">
          {error}
        </p>
      )}
    </li>
  );
}

/** People counting on the caller, or asking to. Nothing at all when there are none. */
export function SafehandContact() {
  const rows = useQuery(api.safehand.forContact);
  if (!rows || rows.length === 0) return null;
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4">
      <h2 className="font-bold">People counting on you</h2>
      <ul className="divide-y divide-neutral-100">
        {[...rows]
          .sort((a, b) => Number(a.agreed) - Number(b.agreed))
          .map((row) => (
            <ContactRow key={row._id} row={row} />
          ))}
      </ul>
    </section>
  );
}
