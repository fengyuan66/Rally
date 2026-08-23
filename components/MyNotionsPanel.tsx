"use client";

import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";

/** A signed-in user's rooms, including private rooms that are not discoverable. */
export function MyNotionsPanel() {
  const router = useRouter();
  const notions = useQuery(api.notions.mine);

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="font-semibold">Notions you&apos;re in</p>
      <p className="mt-1 text-sm text-neutral-500">Open a room, check its details, or leave it.</p>

      <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
        {notions === undefined && <p className="text-sm text-neutral-500">Loading…</p>}
        {notions?.length === 0 && (
          <p className="text-sm text-neutral-500">You haven&apos;t joined a Notion yet.</p>
        )}
        {notions?.map(({ notion, role }) => (
          <button
            key={notion._id}
            onClick={() => router.push(`/notion/${notion._id}`)}
            className="w-full rounded-xl border border-neutral-200 p-3 text-left hover:border-blue-300 hover:bg-blue-50"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">{notion.title}</p>
              {role === "owner" && <span title="You own this Notion">👑</span>}
            </div>
            <p className="mt-1 text-sm text-neutral-600">{notion.placeName}</p>
            <p className="mt-1 text-xs text-neutral-500">
              {notion.state === "closed" ? "Closed" : "Open"} · {notion.type}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}
