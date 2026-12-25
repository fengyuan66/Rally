"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { errorText } from "@/lib/errorText";

/** The owner ends the plan for everybody, so it asks first. Before the start, that calls it off. */
export function CloseNotion({ notionId, happened }: { notionId: Id<"notions">; happened: boolean }) {
  const router = useRouter();
  const close = useMutation(api.notions.close);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = happened ? "Close this Notion" : "Call off this plan";

  async function handleClose() {
    setBusy(true);
    setError(null);
    try {
      await close({ notionId });
      if (!happened) return router.push("/");
      setAsking(false); // The room stays, and opens on the reviews.
    } catch (cause) {
      setError(errorText(cause, "Couldn’t close it. Try again."));
    }
    setBusy(false);
  }

  if (!asking) {
    return (
      <button
        onClick={() => setAsking(true)}
        className="mt-3 w-full rounded-lg border border-red-300 py-2 text-sm font-semibold text-red-600"
      >
        {label}
      </button>
    );
  }
  return (
    <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3">
      <p className="text-sm font-semibold text-red-800">{label}?</p>
      <p className="mt-1 text-sm text-red-700">
        {happened
          ? "It ends for everyone, and you can all review how it went. This can’t be undone."
          : "Everyone in it is told, and hands that were up go back up. This can’t be undone."}
      </p>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={() => setAsking(false)}
          disabled={busy}
          className="flex-1 rounded-lg border border-neutral-300 bg-white py-2 text-sm font-semibold disabled:opacity-50"
        >
          Keep it
        </button>
        <button
          onClick={handleClose}
          disabled={busy}
          className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {happened ? "Close it" : "Call it off"}
        </button>
      </div>
    </div>
  );
}
