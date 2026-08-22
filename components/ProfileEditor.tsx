"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { ReviewStanding } from "@/components/ReviewStanding";

interface ProfileEditorProps {
  userId: Id<"users">;
}

// Lets the current dev user view and edit their about-me profile
// (plan.md section 2). Reads live via api.users.get, saves via
// api.users.updateProfile.
export function ProfileEditor({ userId }: ProfileEditorProps) {
  const user = useQuery(api.users.get, { userId });
  const updateProfile = useMutation(api.users.updateProfile);

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [blurb, setBlurb] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user && !editing) {
      setName(user.name);
      setBlurb(user.blurb);
    }
  }, [user, editing]);

  if (user === undefined) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
        <p className="text-sm text-neutral-500">Loading profile…</p>
      </div>
    );
  }

  if (user === null) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
        <p className="text-sm text-neutral-500">Profile not found.</p>
      </div>
    );
  }

  async function handleSave() {
    setSaving(true);
    try {
      await updateProfile({ userId, name, blurb });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setName(user!.name);
    setBlurb(user!.blurb);
    setEditing(false);
  }

  if (!editing) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-semibold">{user.name}</p>
            {user.blurb ? (
              <p className="mt-1 text-sm text-neutral-600">{user.blurb}</p>
            ) : (
              <p className="mt-1 text-sm italic text-neutral-400">No blurb yet.</p>
            )}
          </div>
          <button
            onClick={() => setEditing(true)}
            className="shrink-0 rounded-xl border border-neutral-300 px-3 py-1 text-sm font-semibold"
          >
            Edit
          </button>
        </div>
        <div className="mt-3 border-t border-neutral-200 pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Standing</p>
          <div className="mt-1">
            <ReviewStanding userId={userId} viewerId={userId} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <div className="space-y-3">
        <div>
          <label className="text-sm font-semibold">Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="text-sm font-semibold">About me</label>
          <textarea
            value={blurb}
            onChange={(e) => setBlurb(e.target.value)}
            placeholder="tell people a bit about yourself"
            rows={3}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex-1 rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
          <button
            onClick={handleCancel}
            disabled={saving}
            className="flex-1 rounded-xl border border-neutral-300 py-2 font-semibold disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
