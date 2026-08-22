"use client";

import { useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { ID_DOCUMENT_LABELS } from "@/lib/idCheck";

interface IdCheckPanelProps {
  userId: Id<"users">;
  /** Rendered above the form, e.g. "you tried to make a Public Notion". */
  reason?: string;
  onVerified?: () => void;
}

type DocumentType = "passport" | "drivers_license" | "national_id";

// The ID check from plan.md 3.5. The document fields below go straight to the
// provider (convex/idCheckProvider.ts) and are never stored -- only the
// decision comes back.
export function IdCheckPanel({ userId, reason, onVerified }: IdCheckPanelProps) {
  const status = useQuery(api.idCheck.status, { userId });
  const submit = useAction(api.idCheck.submit);

  const [documentType, setDocumentType] = useState<DocumentType>("passport");
  const [documentNumber, setDocumentNumber] = useState("");
  const [fullName, setFullName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (status === undefined) {
    return <p className="text-sm text-neutral-500">Loading ID check…</p>;
  }
  if (status === null) {
    return <p className="text-sm text-neutral-500">Profile not found.</p>;
  }

  const canSubmit =
    documentNumber.trim().length > 0 && fullName.trim().length > 0 && dateOfBirth.length > 0;

  async function handleSubmit() {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await submit({
        userId,
        documentType,
        documentNumber: documentNumber.trim(),
        fullName: fullName.trim(),
        dateOfBirth,
      });
      if (result.outcome === "verified") {
        setDocumentNumber("");
        onVerified?.();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The ID check could not be sent.");
    } finally {
      setSubmitting(false);
    }
  }

  if (status.status === "verified") {
    return (
      <div className="space-y-1">
        <p className="text-sm font-semibold text-green-700">✅ ID checked</p>
        <p className="text-xs text-neutral-500">
          {ID_DOCUMENT_LABELS[status.documentType ?? ""] ?? "Document"} accepted
          {status.decidedAt ? ` on ${new Date(status.decidedAt).toLocaleDateString()}` : ""}. You can
          create Public Notions.
        </p>
      </div>
    );
  }

  if (status.status === "pending") {
    return (
      <div className="space-y-1">
        <p className="text-sm font-semibold text-amber-700">⏳ ID check in review</p>
        <p className="text-xs text-neutral-500">
          The provider is still looking at your document. Public Notions unlock the moment it
          clears — this page updates on its own.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-semibold">Verify your ID</p>
        <p className="mt-1 text-xs text-neutral-500">
          {reason ??
            "Rally checks IDs before anyone opens a Notion to strangers. It takes a minute and you only do it once."}
        </p>
      </div>

      {status.status === "rejected" && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          Your last check was refused: {status.rejectionReason ?? "the document could not be read."}{" "}
          You can try again below.
        </p>
      )}

      <div className="space-y-2">
        <label className="block text-xs font-semibold text-neutral-600">
          Document
          <select
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value as DocumentType)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal"
          >
            {status.documentTypes.map((t: string) => (
              <option key={t} value={t}>
                {ID_DOCUMENT_LABELS[t] ?? t}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-semibold text-neutral-600">
          Full name as printed
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="block text-xs font-semibold text-neutral-600">
          Document number
          <input
            value={documentNumber}
            onChange={(e) => setDocumentNumber(e.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="block text-xs font-semibold text-neutral-600">
          Date of birth
          <input
            type="date"
            value={dateOfBirth}
            onChange={(e) => setDateOfBirth(e.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal"
          />
        </label>
      </div>

      <button
        onClick={handleSubmit}
        disabled={!canSubmit || submitting}
        className="w-full rounded-xl bg-blue-600 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {submitting ? "Checking…" : "Submit ID check"}
      </button>

      {error && <p className="text-xs text-red-600">{error}</p>}

      <p className="text-[11px] leading-snug text-neutral-400">
        Rally sends these details to the ID provider and keeps only the result — the document number
        is never stored.
        {status.usingStubProvider && (
          <>
            {" "}
            <span className="font-semibold text-amber-700">
              Development build: no real provider is connected yet. Any document number of six or
              more characters passes; one starting with REJECT is refused; you must be{" "}
              {status.minimumAgeYears} or older.
            </span>
          </>
        )}
      </p>
    </div>
  );
}
