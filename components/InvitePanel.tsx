"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { InviteShare } from "@/components/InviteShare";
import {
  MEMBER_CAP_MAX,
  MEMBER_CAP_MIN,
  MIN_JOIN_PASSWORD_LENGTH,
  clampMemberCap,
  isValidJoinPassword,
} from "@/lib/notionJoin";

interface InvitePanelProps {
  notionId: Id<"notions">;
  isOwner: boolean;
}

/**
 * The room's invite tab. Everyone in the room can pass the link on; only the
 * owner sees the lobby controls, which is the split plan.md 3.3 asks for
 * ("the owner of a Notion controls these settings").
 */
export function InvitePanel({ notionId, isOwner }: InvitePanelProps) {
  const lobby = useQuery(api.notions.lobby, { notionId });
  const updateLobby = useMutation(api.notions.updateLobby);
  const [password, setPassword] = useState("");
  const [capDraft, setCapDraft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
      setNote(done);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That didn’t work.");
    } finally {
      setBusy(false);
    }
  }

  if (lobby === undefined) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (lobby === null) return <p className="text-sm text-neutral-500">This Notion is gone.</p>;

  const cap = capDraft ?? lobby.memberCap ?? MEMBER_CAP_MIN;

  return (
    <div className="space-y-3">
      <InviteShare notionId={notionId} isOwner={isOwner} />

      {isOwner ? (
        <div className="rounded-xl border border-neutral-200 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Lobby settings
          </p>

          <div className="mt-2">
            <p className="text-sm font-medium">Member cap</p>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="range"
                min={MEMBER_CAP_MIN}
                max={MEMBER_CAP_MAX}
                value={cap}
                onChange={(event) => setCapDraft(Number(event.target.value))}
                className="min-w-0 flex-1 accent-blue-600"
                aria-label="Member cap"
              />
              <span className="w-14 shrink-0 text-right text-sm font-semibold text-blue-700">
                {cap}
              </span>
            </div>
            <div className="mt-1 flex gap-2">
              <button
                disabled={busy}
                onClick={() =>
                  run(
                    () => updateLobby({ notionId, memberCap: clampMemberCap(cap) }),
                    `Cap set to ${clampMemberCap(cap)}.`,
                  )
                }
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Save cap
              </button>
              {lobby.memberCap !== null && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(() => updateLobby({ notionId, memberCap: null }), "Cap removed.")
                  }
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  No cap
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 border-t border-neutral-100 pt-3">
            <label htmlFor="lobby-password" className="text-sm font-medium">
              Join password
            </label>
            <p className="text-xs text-neutral-500">
              {lobby.hasJoinPassword
                ? "Set. People can join with this Notion’s name and password."
                : "Not set. Only the link lets people in."}
            </p>
            <input
              id="lobby-password"
              type="text"
              value={password}
              autoComplete="off"
              onChange={(event) => setPassword(event.target.value)}
              placeholder={lobby.hasJoinPassword ? "Replace the password" : "Set a password"}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
            <div className="mt-1 flex gap-2">
              <button
                disabled={busy || !isValidJoinPassword(password)}
                onClick={() =>
                  run(async () => {
                    await updateLobby({ notionId, joinPassword: password });
                    setPassword("");
                  }, "Password saved.")
                }
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Save password
              </button>
              {lobby.hasJoinPassword && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(() => updateLobby({ notionId, joinPassword: null }), "Password removed.")
                  }
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Remove
                </button>
              )}
            </div>
            {password.length > 0 && !isValidJoinPassword(password) && (
              <p className="mt-1 text-xs text-neutral-500">
                At least {MIN_JOIN_PASSWORD_LENGTH} characters.
              </p>
            )}
          </div>

          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
          {note && <p className="mt-2 text-sm text-green-700">{note}</p>}
        </div>
      ) : (
        <p className="text-xs text-neutral-500">
          Only the owner can change the cap or the password.
        </p>
      )}
    </div>
  );
}
