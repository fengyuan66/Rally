"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { errorText } from "@/lib/errorText";
import { clockTime } from "@/lib/clock";

/** Shows this feature in the Notion room (app/notion/[id]/page.tsx). */
export const READY: boolean = true;

export interface LetFriendKnowProps {
  notionId: Id<"notions">;
  /** The signed-in user, for labelling only: the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** For showing the right controls only: the server is the real gate. */
  isOwner: boolean;
  /** The Notion is over. */
  closed: boolean;
}

/** One tap, pick a friend, and they get one automatic message with the plan. */
export function LetFriendKnow({ notionId, closed }: LetFriendKnowProps) {
  const options = useQuery(api.letKnow.options, closed ? "skip" : { notionId });
  const send = useMutation(api.letKnow.send);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState<Id<"users"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (closed || !options) return null;

  async function handleSend(toUserId: Id<"users">) {
    setSending(toUserId);
    setError(null);
    try {
      await send({ notionId, toUserId });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSending(null);
    }
  }

  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Let a friend know you’re there</h2>
      {!open ? (
        <>
          <p className="mt-1 text-sm text-neutral-600">
            Sends one friend a short message with this plan. They don’t join it.
          </p>
          <button
            onClick={() => setOpen(true)}
            className="mt-2 w-full rounded-xl bg-blue-600 py-2 font-semibold text-white"
          >
            Let a friend know
          </button>
        </>
      ) : (
        <>
          <p className="mt-2 rounded-lg bg-neutral-50 px-3 py-2 text-sm">“{options.text}”</p>
          <p className="mt-1 text-xs text-neutral-600">
            With it they see the plan’s name, place and times, and nothing else from this room.
          </p>
          {options.friends.length === 0 && (
            <p className="mt-2 text-sm text-neutral-600">You have no friends in Rally yet.</p>
          )}
          <ul className="mt-2 divide-y divide-neutral-100">
            {options.friends.map(({ user, lastSentAt }) => (
              <li key={user._id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{user.name}</span>
                  {lastSentAt !== null && (
                    <span className="block text-xs text-green-700">
                      ✅ Told at {clockTime(lastSentAt)}
                    </span>
                  )}
                </span>
                <button
                  disabled={sending !== null}
                  onClick={() => handleSend(user._id)}
                  className="shrink-0 rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-semibold disabled:opacity-50"
                >
                  {sending === user._id ? "Sending…" : lastSentAt === null ? "Send" : "Send again"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
