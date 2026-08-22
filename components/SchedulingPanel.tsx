"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface SchedulingPanelProps {
  notionId: Id<"notions">;
  userId: Id<"users">;
}

export function SchedulingPanel({ notionId, userId }: SchedulingPanelProps) {
  const slots = useQuery(api.schedule.listForNotion, { notionId, userId });
  const proposeSlot = useMutation(api.schedule.proposeSlot);
  const pickSlot = useMutation(api.schedule.pickSlot);

  const [label, setLabel] = useState("");
  const [datetime, setDatetime] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !datetime) return;
    const startTime = new Date(datetime).getTime();
    if (Number.isNaN(startTime)) return;

    setSubmitting(true);
    try {
      await proposeSlot({ notionId, label: label.trim(), startTime, proposedBy: userId });
      setLabel("");
      setDatetime("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Scheduling</h2>
      <p className="mt-1 text-sm text-neutral-600">Pick a time that works for you.</p>

      <div className="mt-3 space-y-2">
        {slots === undefined && <p className="text-sm text-neutral-500">Loading…</p>}
        {slots?.length === 0 && (
          <p className="text-sm text-neutral-500">No times proposed yet.</p>
        )}
        {slots?.map((slot) => (
          <div
            key={slot._id}
            className="flex items-center justify-between rounded-xl border border-neutral-200 p-2"
          >
            <div>
              <p className="text-sm font-semibold">{slot.label}</p>
              <p className="text-xs text-neutral-500">
                {new Date(slot.startTime).toLocaleString()} · {slot.pickCount}{" "}
                {slot.pickCount === 1 ? "pick" : "picks"}
              </p>
            </div>
            <button
              onClick={() => pickSlot({ slotId: slot._id, userId })}
              className={
                slot.pickedByMe
                  ? "rounded-xl bg-blue-600 px-3 py-1 text-sm font-semibold text-white"
                  : "rounded-xl border border-neutral-300 px-3 py-1 text-sm font-semibold text-neutral-700"
              }
            >
              {slot.pickedByMe ? "Picked" : "Pick"}
            </button>
          </div>
        ))}
      </div>

      <form onSubmit={handlePropose} className="mt-4 space-y-2 border-t border-neutral-200 pt-3">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label (e.g. Saturday brunch)"
          className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          type="datetime-local"
          value={datetime}
          onChange={(e) => setDatetime(e.target.value)}
          className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={submitting || !label.trim() || !datetime}
          className="w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
        >
          {submitting ? "Proposing…" : "Propose time"}
        </button>
      </form>
    </div>
  );
}
