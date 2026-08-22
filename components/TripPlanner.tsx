"use client";

import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface TripPlannerProps {
  notionId: Id<"notions">;
  userId: Id<"users">;
}

export function TripPlanner({ notionId, userId }: TripPlannerProps) {
  const items = useQuery(api.tripPlanner.list, { notionId });
  const addItem = useMutation(api.tripPlanner.addItem);
  const removeItem = useMutation(api.tripPlanner.removeItem);
  const reorder = useMutation(api.tripPlanner.reorder);
  const generateItinerary = useAction(api.tripPlanner.generateItinerary);

  const [label, setLabel] = useState("");
  const [timeLabel, setTimeLabel] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !timeLabel.trim()) return;
    await addItem({ notionId, label: label.trim(), timeLabel: timeLabel.trim(), addedBy: userId });
    setLabel("");
    setTimeLabel("");
  }

  async function handleGenerate() {
    setError(null);
    setGenerating(true);
    try {
      await generateItinerary({ notionId, userId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate itinerary");
    } finally {
      setGenerating(false);
    }
  }

  async function move(index: number, direction: -1 | 1) {
    if (!items) return;
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const ids = items.map((item) => item._id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await reorder({ ids });
  }

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Trip planner</h2>
        <button
          onClick={handleGenerate}
          disabled={generating}
          className="rounded-xl bg-blue-600 py-2 px-3 font-semibold text-white disabled:opacity-50"
        >
          {generating ? "Generating…" : "Generate with AI"}
        </button>
      </div>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <ul className="mt-3 space-y-2">
        {items === undefined && <p className="text-sm text-neutral-500">Loading…</p>}
        {items?.length === 0 && (
          <p className="text-sm text-neutral-500">No itinerary yet. Add a step or generate one with AI.</p>
        )}
        {items?.map((item, index) => (
          <li
            key={item._id}
            className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50 p-3"
          >
            <div>
              <p className="text-sm font-semibold text-neutral-900">{item.label}</p>
              <p className="text-xs text-neutral-500">{item.timeLabel}</p>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => move(index, -1)}
                disabled={index === 0}
                aria-label="Move up"
                className="rounded-lg border border-neutral-200 px-2 py-1 text-sm disabled:opacity-30"
              >
                ↑
              </button>
              <button
                onClick={() => move(index, 1)}
                disabled={items ? index === items.length - 1 : true}
                aria-label="Move down"
                className="rounded-lg border border-neutral-200 px-2 py-1 text-sm disabled:opacity-30"
              >
                ↓
              </button>
              <button
                onClick={() => removeItem({ itemId: item._id })}
                aria-label="Remove step"
                className="rounded-lg border border-neutral-200 px-2 py-1 text-sm text-red-600"
              >
                ✕
              </button>
            </div>
          </li>
        ))}
      </ul>

      <form onSubmit={handleAdd} className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Step, e.g. 'Grab a table'"
          className="flex-1 rounded-xl border border-neutral-200 px-3 py-2 text-sm"
        />
        <input
          value={timeLabel}
          onChange={(e) => setTimeLabel(e.target.value)}
          placeholder="Time, e.g. '7:00 PM'"
          className="w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm sm:w-32"
        />
        <button
          type="submit"
          className="rounded-xl bg-blue-600 py-2 px-3 font-semibold text-white"
        >
          Add
        </button>
      </form>
    </div>
  );
}
