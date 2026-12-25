"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useCurrentUser } from "@/lib/currentUser";
import { ADULT_AGE, isUnder18 } from "@/lib/age";
import { errorText } from "@/lib/errorText";

/** Birth date, and whether robots may look at past activity. Both are private. */
export function PrivacySettings() {
  const { user } = useCurrentUser();
  const setBirthDate = useMutation(api.users.setBirthDate);
  const setAllowPastActivity = useMutation(api.users.setAllowPastActivity);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;
  const value = draft ?? user.birthDate ?? "";
  const changed = draft !== null && draft !== "" && draft !== user.birthDate;

  async function run(work: () => Promise<unknown>) {
    setSaving(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label
        htmlFor="birth-date"
        className="text-xs font-semibold uppercase tracking-wide text-neutral-400"
      >
        Birth date
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id="birth-date"
          type="date"
          value={value}
          min="1900-01-01"
          max={new Date().toISOString().slice(0, 10)}
          onChange={(event) => setDraft(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-2 py-1 text-sm"
        />
        {changed && (
          <button
            onClick={() =>
              run(async () => {
                await setBirthDate({ birthDate: draft });
                setDraft(null);
              })
            }
            disabled={saving}
            className="rounded-lg bg-blue-600 px-3 py-1 text-sm font-semibold text-white disabled:opacity-50"
          >
            Save
          </button>
        )}
      </div>
      {changed && isUnder18(draft) && (
        <p className="mt-1 text-xs font-medium text-amber-800">
          Check the year. Once saved, you can’t change this to {ADULT_AGE} or over.
        </p>
      )}
      <p className="mt-1 text-xs text-neutral-500">
        Only you can see this.{" "}
        {!user.birthDate
          ? "Without it, Rally only puts you in plans with friends."
          : isUnder18(user.birthDate)
            ? `You’re under ${ADULT_AGE}, so Rally only puts you in plans with friends.`
            : `You’re ${ADULT_AGE} or over, so you can also meet new people.`}
      </p>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={user.allowPastActivity}
          disabled={saving}
          onChange={(event) => {
            const allow = event.target.checked;
            void run(() => setAllowPastActivity({ allow }));
          }}
          className="mt-0.5 accent-blue-600"
        />
        <span>
          Use my past Rally activity
          <span className="block text-xs text-neutral-500">
            Lets Rally’s robots look at plans you joined before, to suggest better ones.
          </span>
        </span>
      </label>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
