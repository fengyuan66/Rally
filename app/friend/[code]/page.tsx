"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { errorText } from "@/lib/errorText";

/** Where a personal friend link leads: who it is, and a button to ask. */
export default function FriendLink({ params }: { params: Promise<{ code: string }> }) {
  const code = decodeURIComponent(use(params).code);
  const found = useQuery(api.friends.byCode, { code });
  const request = useMutation(api.friends.requestByCode);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRequest() {
    setAsking(true);
    setError(null);
    try {
      await request({ code });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setAsking(false);
    }
  }

  return (
    <main className="flex h-dvh items-center justify-center bg-neutral-100 p-6">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-5 shadow-xl">
        {found === undefined && <p className="text-neutral-500">Loading…</p>}
        {found === null && (
          <>
            <p className="font-semibold">This friend link doesn’t work any more.</p>
            <p className="mt-1 text-sm text-neutral-500">Ask them for a new one.</p>
          </>
        )}
        {found && (
          <>
            <h1 className="text-xl font-bold">{found.user.name}</h1>
            {found.user.blurb && <p className="mt-1 text-neutral-600">{found.user.blurb}</p>}
            {found.relation === "self" && (
              <p className="mt-3 text-sm text-neutral-500">
                This is your own link. Send it to someone you’d like as a friend.
              </p>
            )}
            {found.relation === "friends" && (
              <p className="mt-3 text-sm text-emerald-700">You’re friends.</p>
            )}
            {found.relation === "sent" && (
              <p className="mt-3 text-sm text-neutral-500">
                Request sent. You’ll be friends once they say yes.
              </p>
            )}
            {(found.relation === "none" || found.relation === "received") && (
              <button
                onClick={handleRequest}
                disabled={asking}
                className="mt-4 w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
              >
                {found.relation === "received" ? "Accept as a friend" : "Ask to be friends"}
              </button>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {error}
          </p>
        )}
        <div className="mt-4 flex gap-4 text-sm font-semibold text-neutral-500">
          <Link href="/friends">Your friends</Link>
          <Link href="/">Map</Link>
        </div>
      </div>
    </main>
  );
}
