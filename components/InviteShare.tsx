"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { inviteUrl } from "@/lib/notionJoin";

interface InviteShareProps {
  notionId: Id<"notions">;
  /** Only the owner may replace the link — `updateLobby` refuses everyone else. */
  isOwner?: boolean;
}

/**
 * The invite half of the RALLY flow: a link anyone can open, and a reminder
 * that the room's name and password are the other way in (plan.md 3.3).
 * Member-only — `notions.lobby` refuses anyone else — so the link cannot leak
 * to a stranger who merely knows the Notion's id.
 */
export function InviteShare({ notionId, isOwner = false }: InviteShareProps) {
  const lobby = useQuery(api.notions.lobby, { notionId });
  const rotate = useMutation(api.notions.updateLobby);
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [origin, setOrigin] = useState("");

  // window.location is not available while the page renders on the server.
  useEffect(() => setOrigin(window.location.origin), []);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2_000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (lobby === undefined) return <p className="text-sm text-neutral-500">Loading invite…</p>;
  if (lobby === null || !lobby.inviteCode) {
    return (
      <p className="text-sm text-neutral-500">
        This Notion was made before invite links existed. Share its name and password instead.
      </p>
    );
  }

  const link = origin ? inviteUrl(origin, lobby.inviteCode) : "";

  async function handleCopy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Clipboard access can be refused; the input below is selectable, so
      // the user can still copy by hand.
      setCopied(false);
    }
  }

  async function handleRotate() {
    setRotating(true);
    try {
      await rotate({ notionId, rotateInvite: true });
    } finally {
      setRotating(false);
    }
  }

  return (
    <div className="rounded-xl border border-neutral-200 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Invite link</p>
      <div className="mt-1 flex gap-2">
        <input
          readOnly
          value={link}
          onFocus={(event) => event.currentTarget.select()}
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-2 py-1.5 text-xs"
          aria-label="Invite link"
        />
        <button
          onClick={handleCopy}
          className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      <p className="mt-2 text-xs text-neutral-500">
        {lobby.hasJoinPassword ? (
          <>
            Or tell them the name — <span className="font-semibold">{lobby.joinName}</span> — and
            the password you set.
          </>
        ) : (
          <>Anyone with this link can join. Set a password to close it off.</>
        )}
      </p>
      <p className="mt-1 text-xs text-neutral-500">
        {lobby.memberCount} in{lobby.memberCap ? ` of ${lobby.memberCap}` : ""}
      </p>

      {isOwner && (
        <button
          onClick={handleRotate}
          disabled={rotating}
          className="mt-2 text-xs font-semibold text-neutral-500 underline disabled:opacity-50"
        >
          {rotating ? "Making a new link…" : "Replace this link"}
        </button>
      )}
    </div>
  );
}
