"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface ReviewStandingProps {
  /**
   * Whose standing to show. Omit for the signed-in user's own standing, which
   * is the only case where individual comments come back.
   */
  userId?: Id<"users">;
}

/**
 * The aggregate standing on the about-me profile (plan.md section 2 + 3.5):
 * one number a stranger can read before joining a Notion with this person.
 */
export function ReviewStanding({ userId }: ReviewStandingProps) {
  const standing = useQuery(api.reviews.standing, userId ? { userId } : {});

  if (standing === undefined) {
    return <p className="text-sm text-neutral-400">Loading standing…</p>;
  }

  if (standing.count === 0) {
    return (
      <p className="text-sm italic text-neutral-400">
        No reviews yet — standing appears after a Notion closes.
      </p>
    );
  }

  const average = standing.averageRating ?? 0;
  const showUpPercent = Math.round((standing.showUpRate ?? 0) * 100);

  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className="text-lg font-bold text-amber-500">
          {"★".repeat(Math.round(average))}
          <span className="text-neutral-300">{"★".repeat(5 - Math.round(average))}</span>
        </span>
        <span className="text-sm font-semibold">{average.toFixed(1)}</span>
        <span className="text-xs text-neutral-500">
          from {standing.count} review{standing.count === 1 ? "" : "s"}
        </span>
      </div>
      <p className="mt-1 text-xs text-neutral-500">Turned up {showUpPercent}% of the time.</p>

      {standing.recent.length > 0 && (
        <ul className="mt-2 space-y-1">
          {standing.recent.map((review) => (
            <li key={review._id} className="text-xs text-neutral-600">
              <span className="text-amber-500">{"★".repeat(review.rating)}</span>{" "}
              <span className="font-medium">{review.notionTitle}</span>
              {review.comment && <> — {review.comment}</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
