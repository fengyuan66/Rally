"use client";

import { SafetyNote } from "@/components/SafetyNote";

interface NotionCardProps {
  title: string;
  blurb: string;
  placeName: string;
  memberNames: string[];
  /** When to set off, from `leaveText`. */
  leaves: string | null;
  walkMinutes: number | null;
  walkingRouteError?: string | null;
  /** The sponsoring business, on a Business / Sponsored Notion (plan.md 3.2). */
  sponsorName?: string | null;
  /** When true, the button asks to join instead of joining outright. */
  requiresApproval?: boolean;
  /** Invites still waiting for an answer. Those people are not in yet. */
  invitedCount?: number;
  /** Someone in it is not a friend of the viewer: show the safety note. */
  hasStrangers?: boolean;
  /** Why the viewer may not join, from the server. */
  refusal?: string | null;
  error?: string | null;
  onJoin: () => void;
  joining?: boolean;
}

export function NotionCard({
  title,
  blurb,
  placeName,
  memberNames,
  leaves,
  walkMinutes,
  walkingRouteError,
  sponsorName,
  requiresApproval,
  invitedCount = 0,
  hasStrangers,
  refusal,
  error,
  onJoin,
  joining,
}: NotionCardProps) {
  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      {sponsorName ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-orange-600">📣 Sponsored</p>
          <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
            {sponsorName}
          </span>
        </div>
      ) : (
        <p className="text-xs font-medium uppercase tracking-wide text-amber-600">⚡ A plan just formed</p>
      )}
      <h2 className="mt-1 text-lg font-bold">{title}</h2>
      <p className="mt-1 text-sm text-neutral-600">{blurb}</p>
      <p className="mt-2 text-sm text-neutral-800">
        {["You", ...memberNames].join(" + ")}
        {invitedCount > 0 && (
          <span className="text-neutral-500"> · {invitedCount} invited, waiting for an answer</span>
        )}
      </p>
      <p className="mt-1 text-sm text-neutral-500">
        {placeName}{leaves && ` · ${leaves}`} · {walkMinutes === null ? walkingRouteError ? "walking route unavailable" : "calculating walking route…" : `${walkMinutes}-min walk`}
      </p>
      {walkingRouteError && <p className="mt-1 text-xs text-amber-700">{walkingRouteError}</p>}
      {hasStrangers && !refusal && <SafetyNote />}
      {(error ?? refusal) && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error ?? refusal}
        </p>
      )}
      <button
        onClick={onJoin}
        disabled={joining || Boolean(refusal)}
        className="mt-3 w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
      >
        {joining ? "Joining…" : requiresApproval ? "Request to join" : "JOIN"}
      </button>
      {requiresApproval && (
        <p className="mt-1 text-center text-xs text-neutral-500">
          The owner approves who joins.
        </p>
      )}
    </div>
  );
}
