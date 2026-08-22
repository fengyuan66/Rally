"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface ReviewPanelProps {
  notionId: Id<"notions">;
  userId: Id<"users">;
}

function Stars({
  value,
  onChange,
}: {
  value: number;
  onChange?: (next: number) => void;
}) {
  return (
    <span className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          disabled={!onChange}
          onClick={() => onChange?.(star)}
          aria-label={`${star} star${star === 1 ? "" : "s"}`}
          className={`text-lg leading-none ${onChange ? "cursor-pointer" : "cursor-default"} ${
            star <= value ? "text-amber-500" : "text-neutral-300"
          }`}
        >
          ★
        </button>
      ))}
    </span>
  );
}

// One row per fellow member: rate them, say whether they turned up, leave a
// note. Everything here is a convenience layer — convex/reviews.ts re-checks
// every rule before it writes.
function SubjectRow({
  notionId,
  userId,
  subject,
}: {
  notionId: Id<"notions">;
  userId: Id<"users">;
  subject: {
    userId: Id<"users">;
    user: { name: string } | null;
    myReview: { _id: Id<"reviews">; rating: number; comment: string; showedUp: boolean } | null;
  };
}) {
  const submit = useMutation(api.reviews.submit);
  const withdraw = useMutation(api.reviews.withdraw);

  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(subject.myReview?.rating ?? 0);
  const [comment, setComment] = useState(subject.myReview?.comment ?? "");
  const [showedUp, setShowedUp] = useState(subject.myReview?.showedUp ?? true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const name = subject.user?.name ?? "someone";
  const saved = subject.myReview;

  async function handleSave() {
    if (rating < 1) {
      setError("Pick a rating first.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await submit({
        notionId,
        reviewerId: userId,
        subjectId: subject.userId,
        rating,
        comment,
        showedUp,
      });
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that review.");
    } finally {
      setSaving(false);
    }
  }

  function startEditing() {
    setRating(saved?.rating ?? 0);
    setComment(saved?.comment ?? "");
    setShowedUp(saved?.showedUp ?? true);
    setError(null);
    setEditing(true);
  }

  if (saved && !editing) {
    return (
      <div className="rounded-xl border border-neutral-200 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{name}</span>
          <Stars value={saved.rating} />
        </div>
        {saved.comment && <p className="mt-1 text-sm text-neutral-600">{saved.comment}</p>}
        <p className="mt-1 text-xs text-neutral-500">
          {saved.showedUp ? "Turned up ✅" : "No-show ⚠️"}
        </p>
        <div className="mt-2 flex gap-2">
          <button
            onClick={startEditing}
            className="rounded-lg border border-neutral-300 px-3 py-1 text-xs font-semibold"
          >
            Edit
          </button>
          <button
            onClick={() => withdraw({ reviewId: saved._id, reviewerId: userId })}
            className="rounded-lg border border-neutral-300 px-3 py-1 text-xs font-semibold text-neutral-500"
          >
            Withdraw
          </button>
        </div>
      </div>
    );
  }

  if (!editing) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200 p-3">
        <span className="text-sm font-semibold">{name}</span>
        <button
          onClick={startEditing}
          className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white"
        >
          Review
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-blue-300 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{name}</span>
        <Stars value={rating} onChange={setRating} />
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm text-neutral-600">
        <input
          type="checkbox"
          checked={showedUp}
          onChange={(event) => setShowedUp(event.target.checked)}
          className="accent-blue-600"
        />
        They turned up
      </label>
      <textarea
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        maxLength={500}
        rows={2}
        placeholder="Anything the next group should know?"
        className="mt-2 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
      />
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex-1 rounded-lg bg-blue-600 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save review"}
        </button>
        <button
          onClick={() => setEditing(false)}
          disabled={saving}
          className="flex-1 rounded-lg border border-neutral-300 py-1.5 text-sm font-semibold disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * The closed-room review step (plan.md section 3.5). Renders only what the
 * server says this user is allowed to do — if `canReview` is false it shows
 * the server's reason instead of a form.
 */
export function ReviewPanel({ notionId, userId }: ReviewPanelProps) {
  const data = useQuery(api.reviews.forNotion, { notionId, userId });

  if (data === undefined) {
    return <p className="text-sm text-neutral-500">Loading reviews…</p>;
  }

  if (!data.canReview) {
    return (
      <div className="rounded-xl bg-neutral-50 p-3">
        <p className="text-sm text-neutral-500">{data.reason}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-sm font-bold">How did it go?</h2>
        <p className="text-xs text-neutral-500">
          {data.submittedCount} of {data.subjects.length} reviewed. Ratings feed each person&apos;s
          standing on their profile.
        </p>
      </div>

      {data.subjects.length === 0 ? (
        <p className="text-sm text-neutral-400">You were the only one here.</p>
      ) : (
        <div className="space-y-2">
          {data.subjects.map((subject) => (
            <SubjectRow
              key={subject.userId}
              notionId={notionId}
              userId={userId}
              subject={subject}
            />
          ))}
        </div>
      )}

      {data.received.length > 0 && (
        <div className="rounded-xl bg-neutral-50 p-3">
          <h3 className="text-sm font-bold">What the group said about you</h3>
          <div className="mt-2 space-y-2">
            {data.received.map((review) => (
              <div key={review._id} className="text-sm">
                <Stars value={review.rating} />
                {review.comment && <p className="text-neutral-600">{review.comment}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
