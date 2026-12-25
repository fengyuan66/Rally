"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { errorText } from "@/lib/errorText";

interface LeaveNotionProps {
  notionId: Id<"notions">;
  isOwner: boolean;
  members: Array<{ userId: Id<"users">; user: { name: string } | null }>;
  currentUserId: Id<"users">;
}

/** Leaving is explicit; owners must choose the member who will take over. */
export function LeaveNotion({ notionId, isOwner, members, currentUserId }: LeaveNotionProps) {
  const router = useRouter();
  const leave = useMutation(api.notions.leave);
  const [expanded, setExpanded] = useState(false);
  const [successorId, setSuccessorId] = useState<Id<"users"> | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const otherMembers = members.filter((member) => member.userId !== currentUserId);

  async function handleLeave() {
    setBusy(true);
    setError(null);
    try {
      await leave({
        notionId,
        ...(isOwner ? { transferToUserId: successorId as Id<"users"> } : {}),
      });
      router.push("/");
    } catch (cause) {
      setError(errorText(cause, "Couldn’t leave this Notion."));
      setBusy(false);
    }
  }

  if (!expanded) {
    return (
      <button
        onClick={() => setExpanded(true)}
        className="mt-3 w-full rounded-lg border border-red-300 py-2 text-sm font-semibold text-red-600"
      >
        Leave this Notion
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3">
      <p className="text-sm font-semibold text-red-800">Leave this Notion?</p>
      {isOwner ? (
        <>
          <p className="mt-1 text-sm text-red-700">
            Choose a current member to take ownership before you leave. The Notion will stay open.
          </p>
          {otherMembers.length > 0 ? (
            <select
              value={successorId}
              onChange={(event) => setSuccessorId(event.target.value as Id<"users">)}
              className="mt-2 w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-sm"
              aria-label="New Notion owner"
            >
              <option value="">Choose a new owner</option>
              {otherMembers.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.user?.name ?? "someone"}
                </option>
              ))}
            </select>
          ) : (
            <p className="mt-2 text-sm text-red-700">Invite someone first, or close the Notion instead.</p>
          )}
        </>
      ) : (
        <p className="mt-1 text-sm text-red-700">You&apos;ll lose access to its chat and member tools.</p>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={() => setExpanded(false)}
          disabled={busy}
          className="flex-1 rounded-lg border border-neutral-300 bg-white py-2 text-sm font-semibold disabled:opacity-50"
        >
          Keep me in
        </button>
        <button
          onClick={handleLeave}
          disabled={busy || (isOwner && (otherMembers.length === 0 || !successorId))}
          className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Leaving…" : isOwner ? "Transfer & leave" : "Leave"}
        </button>
      </div>
    </div>
  );
}
