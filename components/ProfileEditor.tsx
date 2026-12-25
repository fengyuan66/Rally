"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "@/convex/_generated/api";
import { useCurrentUser } from "@/lib/currentUser";
import { ReviewStanding } from "@/components/ReviewStanding";
import { IdCheckPanel } from "@/components/IdCheckPanel";
import { PrivacySettings } from "@/components/PrivacySettings";
import { AlertsSettings } from "@/components/AlertsSettings";
import { useAlerts } from "@/lib/useAlerts";

// Lets the signed-in user view and edit their own about-me profile
// (plan.md section 2). It takes no userId: `api.users.me` reads the caller
// from ctx.auth, and `updateProfile` patches that same row.
export function ProfileEditor() {
  const { user } = useCurrentUser();
  const { signOut } = useAuthActions();
  const { state: alerts, turnOff: turnOffAlerts } = useAlerts();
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

  if (!user) {
    return (
      <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
        <p className="text-sm text-neutral-500">Loading profile…</p>
      </div>
    );
  }

  async function handleSave() {
    setSaving(true);
    try {
      await updateProfile({ name, blurb });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    // Alerts are for whoever is signed in, so they must not go on without them.
    if (alerts === "on") await turnOffAlerts().catch(() => null);
    await signOut();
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
            <ReviewStanding />
          </div>
        </div>
        <div className="mt-3 border-t border-neutral-200 pt-3">
          <PrivacySettings />
        </div>
        <div className="mt-3 border-t border-neutral-200 pt-3">
          <AlertsSettings />
        </div>
        <div className="mt-3 border-t border-neutral-200 pt-3 text-sm">
          <Link href="/safehand" className="font-semibold text-blue-700 underline">
            Safehand
          </Link>
          <p className="text-xs text-neutral-500">
            For a hike or a late walk home: if you don’t respond in time, a friend is told.
          </p>
        </div>
        {/* The ID check lives on the profile because that is where the gate in
            the creation UI sends people (plan.md 3.5). */}
        <div className="mt-3 border-t border-neutral-200 pt-3">
          <IdCheckPanel />
        </div>
        <p className="mt-2 truncate text-xs text-neutral-400">{user.email}</p>
        <button
          onClick={() => void handleSignOut()}
          className="mt-2 w-full rounded-xl border border-neutral-300 py-1.5 text-sm font-semibold text-neutral-600"
        >
          Sign out
        </button>
        {alerts === "on" && (
          <p className="mt-1 text-xs text-neutral-500">Signing out also turns off alerts on this device.</p>
        )}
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
