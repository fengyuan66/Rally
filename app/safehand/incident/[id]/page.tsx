"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { SafehandMessage } from "@/components/SafehandMessage";
import { errorText } from "@/lib/errorText";
import { ago, clockTime, useNow } from "@/lib/clock";

/** One time a safehand went off: what was sent, who has seen it, and if they are fine. */
export default function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const incident = useQuery(api.safehand.incident, { incidentId: id });
  const markSeen = useMutation(api.safehand.markSeen);
  const imFine = useMutation(api.safehand.imFine);
  const now = useNow(15_000);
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

  if (incident === undefined) {
    return <main className="flex h-dvh items-center justify-center">Loading…</main>;
  }
  if (incident === null) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <p>There’s nothing here that you can see.</p>
        <Link href="/safehand" className="font-semibold text-blue-700 underline">
          Go to Safehand
        </Link>
      </main>
    );
  }

  const name = incident.person?.name ?? "Someone";
  const contact = incident.contact?.name ?? "your contact";
  const fine = incident.resolvedAt !== null;
  const delivery = {
    sent: `An alert was sent to ${contact}’s device. That doesn’t prove they saw it.`,
    waiting: `Rally is still trying to alert ${contact}’s device.`,
    failed: `Rally could not alert ${contact}’s device. The message is waiting in their inbox.`,
    off: `${contact} has no working alerts. The message is waiting in their inbox.`,
  };

  return (
    <main className="min-h-dvh bg-neutral-100 p-4">
      <div className="mx-auto max-w-md space-y-4">
        <Link href="/safehand" className="text-sm text-neutral-600">
          ← Safehand
        </Link>
        <header>
          <h1 className="text-2xl font-bold">
            {incident.isMine ? "Your safehand went off" : `${name}’s safehand went off`}
          </h1>
          <p className="text-sm text-neutral-700">
            {clockTime(incident.setOffAt, now)}, {ago(incident.setOffAt, now)}
          </p>
        </header>

        {fine && (
          <p role="status" className="rounded-xl bg-green-100 px-4 py-3 font-semibold text-green-900">
            {incident.isMine ? `You told ${contact} that you’re fine` : `${name} says they’re fine`},{" "}
            {clockTime(incident.resolvedAt!, now)}.
          </p>
        )}

        {incident.isMine ? (
          <section className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4 text-sm">
            <p>
              {incident.contactSeenAt
                ? `✅ ${contact} saw it ${ago(incident.contactSeenAt, now)}.`
                : `${contact} hasn’t marked it as seen yet.`}
            </p>
            {!incident.contactSeenAt && incident.alert && <p>{delivery[incident.alert]}</p>}
            {!fine && (
              <>
                <button
                  disabled={busy}
                  onClick={() => run(() => imFine({ incidentId: incident._id }))}
                  className="w-full rounded-xl bg-blue-600 py-2.5 font-semibold text-white disabled:opacity-50"
                >
                  {busy ? "Telling them…" : `I’m fine, tell ${contact}`}
                </button>
                <p className="font-medium">
                  If you’re in danger, call your local emergency number yourself. Rally hasn’t.
                </p>
              </>
            )}
          </section>
        ) : (
          !fine &&
          (incident.contactSeenAt ? (
            <p className="rounded-xl bg-white px-4 py-3 text-sm">
              ✅ You marked this as seen, and {name} was told. This page changes if {name} says they’re
              fine.
            </p>
          ) : (
            <button
              disabled={busy}
              onClick={() => run(() => markSeen({ incidentId: incident._id }))}
              className="w-full rounded-xl bg-blue-600 py-3 font-semibold text-white disabled:opacity-50"
            >
              {busy ? "One moment…" : "I’ve seen this"}
            </button>
          ))
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <section className="rounded-2xl border border-neutral-200 bg-white p-4">
          {incident.isMine && <h2 className="mb-2 font-bold">What {contact} was sent</h2>}
          <SafehandMessage
            name={name}
            level={incident.level}
            message={incident.message}
            location={incident.location}
            plan={incident.plan}
          />
        </section>
      </div>
    </main>
  );
}
