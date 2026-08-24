"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useCurrentUser } from "@/lib/currentUser";

interface ContactSharePanelProps {
  notionId: Id<"notions">;
}

type ContactFields = { email?: string; phone?: string; social?: string };

// The contact details a user can hand out, in display order. Kept in lock-step
// with convex/contacts.ts and convex/schema.ts.
const FIELD_META: { key: keyof ContactFields; label: string; placeholder: string; type: string }[] = [
  { key: "email", label: "Email", placeholder: "you@example.com", type: "email" },
  { key: "phone", label: "Phone", placeholder: "+1 555 123 4567", type: "tel" },
  { key: "social", label: "Social", placeholder: "@handle / Discord / …", type: "text" },
];

function sharedSummary(fields: ContactFields): string {
  const parts = FIELD_META.filter((f) => fields[f.key]).map((f) => `${f.label}: ${fields[f.key]}`);
  return parts.join(" · ");
}

// One row per fellow member: choose which of your own contact details to expose
// to just that person, save, or revoke. Everything here is a convenience layer —
// convex/contacts.ts re-checks every rule before it writes, and only ever hands
// a value to the recipient the sharer named.
function MemberRow({
  notionId,
  member,
  myEmail,
}: {
  notionId: Id<"notions">;
  member: {
    userId: Id<"users">;
    user: { name: string } | null;
    sharedFields: ContactFields | null;
  };
  myEmail: string | null;
}) {
  const share = useMutation(api.contacts.share);
  const revoke = useMutation(api.contacts.revoke);

  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState<ContactFields>(member.sharedFields ?? {});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const name = member.user?.name ?? "someone";
  const saved = member.sharedFields;
  const hasSaved = saved !== null && Object.keys(saved).length > 0;

  function startEditing() {
    setFields(saved ?? {});
    setError(null);
    setEditing(true);
  }

  function setField(key: keyof ContactFields, value: string) {
    setFields((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSave() {
    const anyValue = FIELD_META.some((f) => (fields[f.key] ?? "").trim());
    if (!anyValue) {
      setError("Enter at least one detail, or use Revoke to share nothing.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await share({ notionId, toUserId: member.userId, fields });
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRevoke() {
    setSaving(true);
    try {
      await revoke({ notionId, toUserId: member.userId });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  if (hasSaved && !editing) {
    return (
      <div className="rounded-xl border border-neutral-200 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{name}</span>
          <span className="text-xs text-green-700">Shared ✅</span>
        </div>
        <p className="mt-1 break-words text-sm text-neutral-600">{sharedSummary(saved!)}</p>
        <div className="mt-2 flex gap-2">
          <button
            onClick={startEditing}
            className="rounded-lg border border-neutral-300 px-3 py-1 text-xs font-semibold"
          >
            Edit
          </button>
          <button
            onClick={handleRevoke}
            disabled={saving}
            className="rounded-lg border border-neutral-300 px-3 py-1 text-xs font-semibold text-red-600 disabled:opacity-50"
          >
            Revoke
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
          Share contact
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-blue-300 p-3">
      <span className="text-sm font-semibold">{name}</span>
      <p className="mt-0.5 text-xs text-neutral-500">
        Pick only what you want {name} to have. Empty fields stay private.
      </p>
      <div className="mt-2 space-y-2">
        {FIELD_META.map((f) => (
          <div key={f.key}>
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-neutral-500" htmlFor={`${member.userId}-${f.key}`}>
                {f.label}
              </label>
              {f.key === "email" && myEmail && (fields.email ?? "") !== myEmail && (
                <button
                  type="button"
                  onClick={() => setField("email", myEmail)}
                  className="text-xs font-semibold text-blue-600"
                >
                  Use account email
                </button>
              )}
            </div>
            <input
              id={`${member.userId}-${f.key}`}
              type={f.type}
              value={fields[f.key] ?? ""}
              onChange={(event) => setField(f.key, event.target.value)}
              maxLength={200}
              placeholder={f.placeholder}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          </div>
        ))}
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex-1 rounded-lg bg-blue-600 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {saving ? "Saving…" : "Share"}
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
 * The closed-room contact-sharing step (plan.md section 3.6). Default is
 * share-nothing: the user picks each member and each field to expose, and can
 * revoke at any time. Renders only what the server says this user may do — if
 * `canShare` is false it shows the server's reason instead of a form.
 */
export function ContactSharePanel({ notionId }: ContactSharePanelProps) {
  const data = useQuery(api.contacts.forNotion, { notionId });
  const { user } = useCurrentUser();
  const myEmail = user?.email ?? null;

  if (data === undefined) {
    return <p className="text-sm text-neutral-500">Loading contacts…</p>;
  }

  if (!data.canShare) {
    return (
      <div className="rounded-xl bg-neutral-50 p-3">
        <p className="text-sm text-neutral-500">{data.reason}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-sm font-bold">Swap contacts</h2>
        <p className="text-xs text-neutral-500">
          Had a good time? Share your details with the people you want to stay in touch with. You
          choose who gets what, and nothing is shared until you say so — you can revoke any time.
        </p>
      </div>

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
          Share with the group
        </h3>
        {data.members.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-400">You were the only one here.</p>
        ) : (
          <div className="mt-2 space-y-2">
            {data.members.map((member) => (
              <MemberRow
                key={member.userId}
                notionId={notionId}
                member={member}
                myEmail={myEmail}
              />
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl bg-neutral-50 p-3">
        <h3 className="text-sm font-bold">Shared with you</h3>
        {data.received.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-400">
            No one has shared their contact with you yet.
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {data.received.map((entry) => (
              <div key={entry.fromUserId} className="text-sm">
                <p className="font-semibold">{entry.user?.name ?? "someone"}</p>
                <ul className="mt-0.5 space-y-0.5 text-neutral-600">
                  {FIELD_META.filter((f) => entry.fields[f.key]).map((f) => (
                    <li key={f.key} className="break-words">
                      <span className="text-neutral-400">{f.label}: </span>
                      {entry.fields[f.key]}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
