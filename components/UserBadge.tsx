interface UserBadgeProps {
  name: string;
  blurb: string;
}

// Read-only about-me display. No data fetching — parent supplies the fields
// (e.g. from a `members` list joined with `users.get`).
export function UserBadge({ name, blurb }: UserBadgeProps) {
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="font-semibold">{name}</p>
      {blurb ? (
        <p className="mt-1 text-sm text-neutral-600">{blurb}</p>
      ) : (
        <p className="mt-1 text-sm italic text-neutral-400">No blurb yet.</p>
      )}
    </div>
  );
}
