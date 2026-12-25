"use client";

import Link from "next/link";
import { use } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { PlanBasics } from "@/components/PlanBasics";
import { clockTime } from "@/lib/clock";

/** "[Name] would like to let you know…", with the plan attached and nothing else. */
export default function LetKnowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const letKnow = useQuery(api.letKnow.get, { letKnowId: id });
  if (letKnow === undefined) {
    return <main className="flex h-dvh items-center justify-center">Loading…</main>;
  }
  return (
    <main className="min-h-dvh bg-neutral-100 p-4">
      <div className="mx-auto max-w-md space-y-4">
        <Link href="/inbox" className="text-sm text-neutral-600">
          ← inbox
        </Link>
        {letKnow === null ? (
          <p>There’s nothing here that you can see.</p>
        ) : (
          <section className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
            <h1 className="text-lg font-bold">{letKnow.text}</h1>
            <PlanBasics plan={letKnow.plan} />
            <p className="text-xs text-neutral-600">
              Sent {clockTime(letKnow.sentAt)}, and the plan as it was then. It’s just so you know:
              you’re not invited or asked to do anything, and Rally won’t warn you if something changes.
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
