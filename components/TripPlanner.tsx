"use client";

import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { PickedPlace, PlacePicker } from "@/components/PlacePicker";
import { errorText } from "@/lib/errorText";

interface TripPlannerProps {
  notionId: Id<"notions">;
  /** Used to seed the "attach a place" search near the user, or the Notion's
   *  own meeting spot when the user's own location isn't known yet. */
  location: { lat: number; lng: number } | null;
  /** Moves the room map to a step's location. */
  onViewOnMap: (spot: { lat: number; lng: number; name: string }) => void;
}

export function TripPlanner({ notionId, location, onViewOnMap }: TripPlannerProps) {
  const items = useQuery(api.tripPlanner.list, { notionId });
  const addItem = useMutation(api.tripPlanner.addItem);
  const removeItem = useMutation(api.tripPlanner.removeItem);
  const reorder = useMutation(api.tripPlanner.reorder);
  const generateItinerary = useAction(api.tripPlanner.generateItinerary);
  const setItemLocation = useMutation(api.tripPlanner.setItemLocation);

  const [label, setLabel] = useState("");
  const [timeLabel, setTimeLabel] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locatingItemId, setLocatingItemId] = useState<Id<"tripItems"> | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !timeLabel.trim()) return;
    await addItem({ notionId, label: label.trim(), timeLabel: timeLabel.trim() });
    setLabel("");
    setTimeLabel("");
  }

  async function handleGenerate() {
    setError(null);
    setGenerating(true);
    try {
      await generateItinerary({ notionId });
    } catch (err) {
      setError(errorText(err, "The trip planner didn’t answer. Try again."));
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
    await reorder({ notionId, ids });
  }

  async function handlePickLocation(itemId: Id<"tripItems">, place: PickedPlace | null) {
    if (!place) return;
    await setItemLocation({
      notionId,
      itemId,
      lat: place.lat,
      lng: place.lng,
      placeId: place.placeId ?? undefined,
      placeName: place.name,
    });
    setLocatingItemId(null);
  }

  async function handleClearLocation(itemId: Id<"tripItems">) {
    await setItemLocation({ notionId, itemId, clear: true });
  }

  // The numbers on the map's path: located steps only, counted in order.
  const stopIds = (items ?? []).filter((item) => item.lat !== undefined).map((item) => item._id);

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
            className="rounded-xl border border-neutral-200 bg-neutral-50 p-3"
          >
            <div className="flex items-center justify-between gap-2">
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
                  onClick={() =>
                    setLocatingItemId(locatingItemId === item._id ? null : item._id)
                  }
                  aria-label="Attach location"
                  className={`rounded-lg border px-2 py-1 text-sm ${
                    locatingItemId === item._id
                      ? "border-violet-600 bg-violet-50"
                      : "border-neutral-200"
                  }`}
                >
                  📍
                </button>
                <button
                  onClick={() => removeItem({ itemId: item._id })}
                  aria-label="Remove step"
                  className="rounded-lg border border-neutral-200 px-2 py-1 text-sm text-red-600"
                >
                  ✕
                </button>
              </div>
            </div>

            {item.lat !== undefined && item.lng !== undefined && (
              <div className="mt-2 flex items-center gap-2 rounded-lg bg-blue-50 px-2 py-1.5 text-xs">
                <span
                  title="This step's number on the map"
                  className="shrink-0 rounded bg-pink-700 px-1.5 font-bold text-white"
                >
                  {stopIds.indexOf(item._id) + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-blue-700">{item.placeName || "Unnamed spot"}</span>
                <button
                  onClick={() =>
                    onViewOnMap({ lat: item.lat!, lng: item.lng!, name: item.placeName || item.label })
                  }
                  className="shrink-0 font-semibold text-blue-700 underline"
                >
                  View on map
                </button>
                <button
                  onClick={() => handleClearLocation(item._id)}
                  className="shrink-0 font-semibold text-blue-700 underline"
                >
                  Clear
                </button>
              </div>
            )}

            {locatingItemId === item._id && (
              <div className="mt-2">
                <PlacePicker
                  location={location}
                  value={null}
                  onChange={(place) => handlePickLocation(item._id, place)}
                />
              </div>
            )}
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
