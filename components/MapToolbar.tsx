"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

// Left-side map toolbar (collabmap.md CM1): lets any room member drop a pin
// on the shared map. `tool`/`pinKind` are lifted to the room page because it
// is the page, not this panel, that owns the map click -> addPin wiring.
// Route/Freedraw/Auto-route (CM2/CM3) are stubbed in as disabled tools so
// this toolbar has an obvious place to grow into.

export type MapTool = "select" | "addPin";
export type PinKind = "start" | "end" | "waypoint" | "custom";

const PIN_KINDS: { id: PinKind; label: string; color: string }[] = [
  { id: "start", label: "Start", color: "#16a34a" },
  { id: "end", label: "End", color: "#dc2626" },
  { id: "waypoint", label: "Waypoint", color: "#2563eb" },
  { id: "custom", label: "Custom", color: "#6b7280" },
];

const PIN_KIND_COLOR: Record<PinKind, string> = Object.fromEntries(
  PIN_KINDS.map((k) => [k.id, k.color]),
) as Record<PinKind, string>;

interface MapToolbarProps {
  notionId: Id<"notions">;
  tool: MapTool;
  onToolChange: (tool: MapTool) => void;
  pinKind: PinKind;
  onPinKindChange: (kind: PinKind) => void;
}

export function MapToolbar({ notionId, tool, onToolChange, pinKind, onPinKindChange }: MapToolbarProps) {
  const pins = useQuery(api.mapFeatures.listPins, { notionId });
  const deletePin = useMutation(api.mapFeatures.deletePin);

  return (
    <div className="absolute left-4 top-4 z-10 w-64 rounded-2xl border border-neutral-200 bg-white p-3 shadow-xl">
      <h2 className="text-sm font-bold text-neutral-900">Map tools</h2>

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <button
          onClick={() => onToolChange("select")}
          className={`rounded-lg px-2 py-1.5 text-xs font-semibold ${
            tool === "select" ? "bg-blue-600 text-white" : "border border-neutral-300 text-neutral-700"
          }`}
        >
          🖱️ Select
        </button>
        <button
          onClick={() => onToolChange("addPin")}
          className={`rounded-lg px-2 py-1.5 text-xs font-semibold ${
            tool === "addPin" ? "bg-blue-600 text-white" : "border border-neutral-300 text-neutral-700"
          }`}
        >
          📍 Add pin
        </button>
        <button
          disabled
          title="Coming soon"
          className="cursor-not-allowed rounded-lg border border-neutral-200 px-2 py-1.5 text-xs font-semibold text-neutral-350 opacity-50"
        >
          〰️ Route
        </button>
        <button
          disabled
          title="Coming soon"
          className="cursor-not-allowed rounded-lg border border-neutral-200 px-2 py-1.5 text-xs font-semibold text-neutral-350 opacity-50"
        >
          ✏️ Freedraw
        </button>
      </div>

      {tool === "addPin" && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-neutral-500">Pin kind — click the map to drop it</p>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            {PIN_KINDS.map((k) => (
              <button
                key={k.id}
                onClick={() => onPinKindChange(k.id)}
                className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold ${
                  pinKind === k.id ? "border-2 border-neutral-900" : "border border-neutral-300"
                }`}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: k.color }} />
                {k.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-3 border-t border-neutral-200 pt-2">
        <p className="text-xs font-semibold text-neutral-500">Pins ({pins?.length ?? 0})</p>
        <ul className="mt-1.5 max-h-52 space-y-1 overflow-y-auto">
          {pins === undefined && <li className="text-xs text-neutral-400">Loading…</li>}
          {pins?.length === 0 && <li className="text-xs text-neutral-400">No pins yet.</li>}
          {pins?.map((pin) => (
            <li key={pin._id} className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-neutral-50">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: PIN_KIND_COLOR[pin.kind] }}
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-neutral-900">{pin.label || pin.kind}</p>
                  <p className="truncate text-[10px] text-neutral-400">
                    added by {pin.createdByUser?.name ?? "someone"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => deletePin({ pinId: pin._id })}
                className="shrink-0 text-xs text-neutral-400 hover:text-red-600"
              >
                delete
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
