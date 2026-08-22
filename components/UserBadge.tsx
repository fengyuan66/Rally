"use client";

import { useCurrentUser } from "@/lib/currentUser";

interface UserBadgeProps {
  /** Omit both to show the signed-in user's own about-me. */
  name?: string;
  blurb?: string;
}

// Read-only about-me display. With props it renders whoever the parent passes
// (e.g. a `members` row); with none it falls back to the signed-in user, read
// from ctx.auth via api.users.me rather than a client-supplied id.
export function UserBadge({ name, blurb }: UserBadgeProps) {
  const { user } = useCurrentUser();
  const displayName = name ?? user?.name;
  const displayBlurb = blurb ?? user?.blurb ?? "";

  if (!displayName) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
        <p className="text-sm text-neutral-500">Loading profile…</p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="font-semibold">{displayName}</p>
      {displayBlurb ? (
        <p className="mt-1 text-sm text-neutral-600">{displayBlurb}</p>
      ) : (
        <p className="mt-1 text-sm italic text-neutral-400">No blurb yet.</p>
      )}
    </div>
  );
}
