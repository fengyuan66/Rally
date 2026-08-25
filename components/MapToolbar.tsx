"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

// Left-side map toolbar (collabmap.md CM1/CM2/CM3): the single home for
// every co-create map tool — pins and routes alike — so the room map has one
// place to pick a tool and one place to see/delete what's been drawn, instead
// of pins living here while route drawing had its own floating panel on the
// map. `tool`/`pinKind` are lifted to the room page because it is the page,
// not this panel, that owns the map click -> addPin/route wiring; pins and
// routes are queried/deleted directly from here since nothing else needs
// that data.

export type MapTool = "select" | "addPin" | "draw" | "freedraw" | "auto";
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

const ROUTE_MODE_LABEL: Record<"freedraw" | "drawn" | "auto", string> = {
  freedraw: "Freedraw",
  drawn: "Drawn route",
  auto: "Auto route",
};

function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function formatRouteSummary(distanceMeters?: number, durationSeconds?: number): string | null {
  if (distanceMeters == null || durationSeconds == null) return null;
  const minutes = Math.max(1, Math.ceil(durationSeconds / 60));
  return `${formatDistance(distanceMeters)} · ${minutes} min walk`;
}

interface MapToolbarProps {
  notionId: Id<"notions">;
  tool: MapTool;
  onToolChange: (tool: MapTool) => void;
  pinKind: PinKind;
  onPinKindChange: (kind: PinKind) => void;
  /** True while a click-to-draw path's finalize snap is in flight. */
  snapping?: boolean;
  /**
   * A road-snapping/auto-route call that failed (e.g. rate-limited) — the
   * route was still saved as a straight line, so this is a heads-up, not an
   * error the user needs to retry anything for.
   */
  routeError?: string | null;
  onDismissRouteError?: () => void;
}

export function MapToolbar({
  notionId,
  tool,
  onToolChange,
  pinKind,
  onPinKindChange,
  snapping,
  routeError,
  onDismissRouteError,
}: MapToolbarProps) {
  const pins = useQuery(api.mapFeatures.listPins, { notionId });
  const deletePin = useMutation(api.mapFeatures.deletePin);
  const routes = useQuery(api.mapFeatures.listRoutes, { notionId });
  const deleteRoute = useMutation(api.mapFeatures.deleteRoute);

  return (
    <div className="absolute left-4 top-4 z-10 w-64 rounded-2xl border border-neutral-200 bg-white p-3 shadow-xl">
      <h2 className="text-sm font-bold text-neutral-900">Map tools</h2>

      {routeError && (
        <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
          <span className="flex-1">{routeError}</span>
          <button
            type="button"
            onClick={onDismissRouteError}
            className="shrink-0 font-bold text-amber-500 hover:text-amber-700"
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      <div className="mt-2 grid grid-cols-3 gap-1.5">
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
          📍 Pin
        </button>
        <button
          onClick={() => onToolChange("draw")}
          className={`rounded-lg px-2 py-1.5 text-xs font-semibold ${
            tool === "draw" ? "bg-blue-600 text-white" : "border border-neutral-300 text-neutral-700"
          }`}
        >
          〰️ Draw
        </button>
        <button
          onClick={() => onToolChange("freedraw")}
          className={`rounded-lg px-2 py-1.5 text-xs font-semibold ${
            tool === "freedraw" ? "bg-blue-600 text-white" : "border border-neutral-300 text-neutral-700"
          }`}
        >
          ✏️ Freedraw
        </button>
        <button
          onClick={() => onToolChange("auto")}
          className={`col-span-2 rounded-lg px-2 py-1.5 text-xs font-semibold ${
            tool === "auto" ? "bg-blue-600 text-white" : "border border-neutral-300 text-neutral-700"
          }`}
        >
          🧭 Auto-route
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

      {tool === "draw" && (
        <p className="mt-3 text-xs text-neutral-500">
          Click to drop anchor points — each one snaps the path to roads/paths. Double-click or
          Enter to finish, Esc to cancel.
          {snapping ? " Snapping to roads…" : ""}
        </p>
      )}
      {tool === "freedraw" && (
        <p className="mt-3 text-xs text-neutral-500">Hold Shift and drag to sketch a path. Release to save it.</p>
      )}
      {tool === "auto" && (
        <p className="mt-3 text-xs text-neutral-500">Click a start point, then an end point.</p>
      )}

      <div className="mt-3 border-t border-neutral-200 pt-2">
        <p className="text-xs font-semibold text-neutral-500">Pins ({pins?.length ?? 0})</p>
        <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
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

      <div className="mt-3 border-t border-neutral-200 pt-2">
        <p className="text-xs font-semibold text-neutral-500">Routes ({routes?.length ?? 0})</p>
        <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
          {routes === undefined && <li className="text-xs text-neutral-400">Loading…</li>}
          {routes?.length === 0 && <li className="text-xs text-neutral-400">No routes yet.</li>}
          {routes?.map((route) => (
            <li key={route._id} className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-neutral-50">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-neutral-900">
                  {route.label || ROUTE_MODE_LABEL[route.mode]}
                </p>
                {formatRouteSummary(route.distanceMeters, route.durationSeconds) && (
                  <p className="truncate text-[10px] text-neutral-400">
                    {formatRouteSummary(route.distanceMeters, route.durationSeconds)}
                  </p>
                )}
              </div>
              <button
                onClick={() => deleteRoute({ routeId: route._id })}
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
