/** "By 7:30 PM", or "by Sat 7:30 PM" when it is not today. */
export function clockTime(at: number): string {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(undefined, {
    weekday: today ? undefined : "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

interface MinimumNoteProps {
  planState: "gathering" | "confirmed" | "fell_through";
  minYeses: number;
  answerBy: number;
  memberCount: number;
}

/** Where a plan with a minimum number of yeses stands (convex/planMinimum.ts). */
export function MinimumNote({ planState, minYeses, answerBy, memberCount }: MinimumNoteProps) {
  if (planState === "confirmed") {
    return (
      <p className="mt-2 rounded-lg bg-green-50 px-3 py-2 text-sm font-medium text-green-800">
        ✅ It’s on. Enough people said yes.
      </p>
    );
  }
  if (planState === "fell_through") {
    return (
      <p className="mt-2 rounded-lg bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
        This one isn’t happening: it needed {minYeses} people by {clockTime(answerBy)}. Nobody counts
        as a no-show, and hands that were up are back up in the Lobby.
      </p>
    );
  }
  const missing = Math.max(0, minYeses - memberCount);
  return (
    <div className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">
      <p className="font-medium">
        ⏳ Needs {missing} more by {clockTime(answerBy)}
      </p>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-blue-200">
        <div
          className="h-full rounded-full bg-blue-600"
          style={{ width: `${Math.min(100, (memberCount / minYeses) * 100)}%` }}
        />
      </div>
      <p className="mt-1 text-xs">
        {memberCount} of {minYeses} are in. If it falls short, it’s called off and hands go back up.
      </p>
    </div>
  );
}
