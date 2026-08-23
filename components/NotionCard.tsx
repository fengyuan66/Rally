"use client";

interface NotionCardProps {
  title: string;
  blurb: string;
  placeName: string;
  memberNames: string[];
  leaveInMinutes: number;
  walkMinutes: number | null;
  walkingRouteError?: string | null;
  onJoin: () => void;
  joining?: boolean;
}

export function NotionCard({
  title,
  blurb,
  placeName,
  memberNames,
  leaveInMinutes,
  walkMinutes,
  walkingRouteError,
  onJoin,
  joining,
}: NotionCardProps) {
  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="text-xs font-medium uppercase tracking-wide text-amber-600">⚡ A plan just formed</p>
      <h2 className="mt-1 text-lg font-bold">{title}</h2>
      <p className="mt-1 text-sm text-neutral-600">{blurb}</p>
      <p className="mt-2 text-sm text-neutral-800">
        You + {memberNames.join(" + ")}
      </p>
      <p className="mt-1 text-sm text-neutral-500">
        {placeName} · leave in {leaveInMinutes} min · {walkMinutes === null ? walkingRouteError ? "walking route unavailable" : "calculating walking route…" : `${walkMinutes}-min walk`}
      </p>
      {walkingRouteError && <p className="mt-1 text-xs text-amber-700">{walkingRouteError}</p>}
      <button
        onClick={onJoin}
        disabled={joining}
        className="mt-3 w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
      >
        {joining ? "Joining…" : "JOIN"}
      </button>
    </div>
  );
}
