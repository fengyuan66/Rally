"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { InviteFriends } from "@/components/InviteFriends";
import { InviteShare } from "@/components/InviteShare";
import { PickedPlace, PlacePicker } from "@/components/PlacePicker";
import { errorText } from "@/lib/errorText";
import {
  HOUSE_RULES_MAX_LENGTH,
  MEMBER_CAP_MAX,
  MEMBER_CAP_MIN,
  MIN_JOIN_PASSWORD_LENGTH,
  clampMemberCap,
  isValidHouseRules,
  isValidJoinPassword,
} from "@/lib/notionJoin";

interface InvitePanelProps {
  notionId: Id<"notions">;
  isOwner: boolean;
}

/** epoch ms → the local wall-clock string a `datetime-local` input wants. */
function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

/**
 * The room's invite tab. Everyone in the room can pass the link on; only the
 * owner sees the lobby controls, which is the split plan.md 3.3 asks for
 * ("the owner of a Notion controls these settings").
 */
export function InvitePanel({ notionId, isOwner }: InvitePanelProps) {
  const lobby = useQuery(api.notions.lobby, { notionId });
  const requests = useQuery(api.notions.listJoinRequests, isOwner ? { notionId } : "skip");
  const updateLobby = useMutation(api.notions.updateLobby);
  const updateLocation = useMutation(api.notions.updateLocation);
  const approveRequest = useMutation(api.notions.approveJoinRequest);
  const denyRequest = useMutation(api.notions.denyJoinRequest);
  const [password, setPassword] = useState("");
  const [placeDraft, setPlaceDraft] = useState<PickedPlace | null>(null);
  const [capDraft, setCapDraft] = useState<number | null>(null);
  const [rulesDraft, setRulesDraft] = useState<string | null>(null);
  const [endsDraft, setEndsDraft] = useState<string | null>(null);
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
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  if (lobby === undefined) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (lobby === null) return <p className="text-sm text-neutral-500">This Notion is gone.</p>;

  const cap = capDraft ?? lobby.memberCap ?? MEMBER_CAP_MIN;
  const rules = rulesDraft ?? lobby.houseRules ?? "";
  const ends = endsDraft ?? (lobby.endsAt !== null ? toLocalInput(lobby.endsAt) : "");

  return (
    <div className="space-y-3">
      {lobby.state !== "closed" && <InviteFriends notionId={notionId} />}
      <InviteShare notionId={notionId} isOwner={isOwner} />

      {isOwner && requests && requests.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
            Requests to join ({requests.length})
          </p>
          <ul className="mt-2 space-y-2">
            {requests.map((request) => (
              <li key={request._id} className="flex items-center justify-between gap-2">
                <span className="truncate text-sm">{request.user?.name ?? "someone"}</span>
                <span className="flex shrink-0 gap-1">
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => approveRequest({ notionId, userId: request.userId }),
                        `${request.user?.name ?? "They"} are in.`,
                      )
                    }
                    className="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(() => denyRequest({ notionId, userId: request.userId }), "Request declined.")
                    }
                    className="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-semibold disabled:opacity-50"
                  >
                    Decline
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {isOwner ? (
        <div className="rounded-xl border border-neutral-200 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Lobby settings
          </p>

          <div className="mt-2">
            <p className="text-sm font-medium">Meeting place</p>
            <p className="mt-0.5 text-xs text-neutral-500">
              {lobby.placeName}
              {lobby.placeAddress ? ` · ${lobby.placeAddress}` : ""}
            </p>
            <p className="mt-1 text-xs text-neutral-500">
              Search for a new place, or drag the meeting-point dot on the map.
            </p>
            <div className="mt-1.5">
              <PlacePicker
                location={{ lat: lobby.lat, lng: lobby.lng }}
                value={placeDraft}
                onChange={setPlaceDraft}
              />
            </div>
            {placeDraft && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await updateLocation({
                      notionId,
                      lat: placeDraft.lat,
                      lng: placeDraft.lng,
                      placeName: placeDraft.name,
                      placeId: placeDraft.placeId ?? undefined,
                      placeAddress: placeDraft.address,
                    });
                    setPlaceDraft(null);
                  }, "Meeting place updated.")
                }
                className="mt-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Move meeting place here
              </button>
            )}
          </div>

          <div className="mt-3 border-t border-neutral-200 pt-3">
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
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={lobby.requiresApproval}
                disabled={busy}
                onChange={(event) =>
                  run(
                    () => updateLobby({ notionId, requiresApproval: event.target.checked }),
                    event.target.checked ? "New joins need your approval." : "Open joins are on.",
                  )
                }
                className="accent-blue-600"
              />
              Approve people before they join
            </label>
            <p className="mt-1 text-xs text-neutral-500">
              Applies to people who find the Notion on the map. The link and password still let
              people straight in.
            </p>
          </div>

          <div className="mt-3 border-t border-neutral-100 pt-3">
            <label htmlFor="lobby-ends" className="text-sm font-medium">
              End time
            </label>
            <p className="text-xs text-neutral-500">
              After this, nobody new can join.
            </p>
            <input
              id="lobby-ends"
              type="datetime-local"
              value={ends}
              onChange={(event) => setEndsDraft(event.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
            <div className="mt-1 flex gap-2">
              <button
                disabled={busy || !ends}
                onClick={() =>
                  run(async () => {
                    await updateLobby({ notionId, endsAt: new Date(ends).getTime() });
                    setEndsDraft(null);
                  }, "End time saved.")
                }
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Save end time
              </button>
              {lobby.endsAt !== null && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await updateLobby({ notionId, endsAt: null });
                      setEndsDraft("");
                    }, "End time removed.")
                  }
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  No end
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 border-t border-neutral-100 pt-3">
            <label htmlFor="lobby-rules" className="text-sm font-medium">
              House rules
            </label>
            <textarea
              id="lobby-rules"
              value={rules}
              maxLength={HOUSE_RULES_MAX_LENGTH}
              onChange={(event) => setRulesDraft(event.target.value)}
              placeholder="One thing everyone who joins should know"
              rows={2}
              className="mt-1 w-full resize-none rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
            <div className="mt-1 flex gap-2">
              <button
                disabled={busy || !isValidHouseRules(rules)}
                onClick={() =>
                  run(async () => {
                    await updateLobby({ notionId, houseRules: rules.trim() || null });
                    setRulesDraft(null);
                  }, "House rules saved.")
                }
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Save rules
              </button>
              {lobby.houseRules !== null && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await updateLobby({ notionId, houseRules: null });
                      setRulesDraft("");
                    }, "House rules cleared.")
                  }
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Clear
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
          Only the owner can change the lobby settings.
        </p>
      )}
    </div>
  );
}
