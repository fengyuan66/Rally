"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Doc, Id } from "@/convex/_generated/dataModel";
import {
  cellToEpochMs,
  formatDateKey,
  formatMinute,
  formatSlotRange,
  slotStartMinute,
} from "@/lib/availability";

interface AvailabilityGridProps {
  pollId: Id<"availabilityPolls">;
  userId: Id<"users">;
  onDeleted?: () => void;
}

type Cell = { dateIndex: number; slotIndex: number };
type Drag = { mode: "add" | "remove"; anchor: Cell; head: Cell };

/** Ascending green ramp, LettuceMeet-style: darker = more people free. */
function heatColor(count: number, max: number): string {
  if (count === 0) return "transparent";
  const t = max <= 1 ? 1 : count / max;
  // 0.18 floor so a single respondent is still visible against white.
  return `rgba(22, 163, 74, ${0.18 + 0.72 * t})`;
}

export function AvailabilityGrid({ pollId, userId, onDeleted }: AvailabilityGridProps) {
  const results = useQuery(api.availability.pollResults, { pollId });
  const setAvailability = useMutation(api.availability.setAvailability);
  const clearMine = useMutation(api.availability.clearMyAvailability);
  const finalizeSlot = useMutation(api.availability.finalizeSlot);
  const unfinalize = useMutation(api.availability.unfinalizePoll);
  const deletePoll = useMutation(api.availability.deletePoll);

  const [mode, setMode] = useState<"me" | "group">("me");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<Cell | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Painted cells for this user, keyed by date. Held locally so a drag feels
  // instant; reconciled with the server whenever we're not mid-drag.
  const [mine, setMine] = useState<Record<string, Set<number>>>({});
  const dragRef = useRef<Drag | null>(null);
  const dirtyRef = useRef(false);
  const mineRef = useRef(mine);
  const pollRef = useRef<Doc<"availabilityPolls"> | null>(null);

  const poll = results?.poll ?? null;
  const slotCount = results?.slotCount ?? 0;
  // Mirrors for the always-mounted pointerup listener, which cannot close over
  // render-scoped values without going stale.
  mineRef.current = mine;
  pollRef.current = poll;

  // Server -> local sync. Skipped while a drag is in flight or an unflushed
  // edit is pending so remote echoes can't yank cells out from under the user.
  const myServerSignature = useMemo(() => {
    if (!results) return null;
    return JSON.stringify(
      results.entries
        .filter((e) => e.userId === userId)
        .map((e) => [e.date, e.slots])
        .sort(),
    );
  }, [results, userId]);

  useEffect(() => {
    if (myServerSignature === null || dragRef.current || dirtyRef.current) return;
    const next: Record<string, Set<number>> = {};
    for (const [date, slots] of JSON.parse(myServerSignature) as [string, number[]][]) {
      next[date] = new Set(slots);
    }
    setMine(next);
  }, [myServerSignature]);

  // Per-cell headcounts and the names behind them, derived once per update.
  const { countByCell, namesByCell, maxCount } = useMemo(() => {
    const countByCell = new Map<string, number>();
    const namesByCell = new Map<string, string[]>();
    let maxCount = 0;
    for (const entry of results?.entries ?? []) {
      for (const slot of entry.slots) {
        const key = `${entry.date}#${slot}`;
        const next = (countByCell.get(key) ?? 0) + 1;
        countByCell.set(key, next);
        namesByCell.set(key, [...(namesByCell.get(key) ?? []), entry.name]);
        if (next > maxCount) maxCount = next;
      }
    }
    return { countByCell, namesByCell, maxCount };
  }, [results]);

  const flush = useCallback(
    async (state: Record<string, Set<number>>, dates: string[]) => {
      dirtyRef.current = true;
      try {
        await setAvailability({
          pollId,
          userId,
          days: dates.map((date) => ({
            date,
            slots: Array.from(state[date] ?? []).sort((a, b) => a - b),
          })),
        });
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't save availability");
      } finally {
        dirtyRef.current = false;
      }
    },
    [pollId, userId, setAvailability],
  );

  // A drag can end anywhere on the page, so the release is handled globally.
  // The listeners stay mounted for the component's whole life rather than
  // only while dragging: a tap released in the same frame as the press would
  // otherwise land before the effect that subscribes, and paint nothing. That
  // means commit reads live state through refs instead of closed-over props.
  useEffect(() => {
    function commit() {
      const active = dragRef.current;
      const poll = pollRef.current;
      dragRef.current = null;
      if (!active || !poll) return;
      setDrag(null);

      const [d0, d1] = ordered(active.anchor.dateIndex, active.head.dateIndex);
      const [s0, s1] = ordered(active.anchor.slotIndex, active.head.slotIndex);
      const touched = poll.dates.slice(d0, d1 + 1);

      const next: Record<string, Set<number>> = {};
      for (const [date, slots] of Object.entries(mineRef.current)) next[date] = new Set(slots);
      for (const date of touched) {
        const set = new Set(next[date] ?? []);
        for (let s = s0; s <= s1; s++) {
          if (active.mode === "add") set.add(s);
          else set.delete(s);
        }
        next[date] = set;
      }
      mineRef.current = next;
      setMine(next);
      void flush(next, touched);
    }

    window.addEventListener("pointerup", commit);
    window.addEventListener("pointercancel", commit);
    return () => {
      window.removeEventListener("pointerup", commit);
      window.removeEventListener("pointercancel", commit);
    };
  }, [flush]);

  if (results === undefined) {
    return <p className="text-sm text-neutral-400">Loading availability…</p>;
  }
  if (results === null || !poll) {
    return <p className="text-sm text-neutral-400">This poll is gone.</p>;
  }

  const isOwner = poll.createdBy === userId;
  const respondentCount = results.respondents.length;

  function isPainted(dateIndex: number, slotIndex: number): boolean {
    const date = poll!.dates[dateIndex];
    const base = mine[date]?.has(slotIndex) ?? false;
    if (!drag) return base;
    const [d0, d1] = ordered(drag.anchor.dateIndex, drag.head.dateIndex);
    const [s0, s1] = ordered(drag.anchor.slotIndex, drag.head.slotIndex);
    const inRect =
      dateIndex >= d0 && dateIndex <= d1 && slotIndex >= s0 && slotIndex <= s1;
    if (!inRect) return base;
    return drag.mode === "add";
  }

  function startDrag(dateIndex: number, slotIndex: number) {
    if (mode !== "me") return;
    const painted = mine[poll!.dates[dateIndex]]?.has(slotIndex) ?? false;
    // Dragging out of a painted cell erases, out of an empty one paints.
    const next: Drag = {
      mode: painted ? "remove" : "add",
      anchor: { dateIndex, slotIndex },
      head: { dateIndex, slotIndex },
    };
    dragRef.current = next;
    setDrag(next);
  }

  function extendDrag(dateIndex: number, slotIndex: number) {
    setHover({ dateIndex, slotIndex });
    if (!dragRef.current) return;
    const next = { ...dragRef.current, head: { dateIndex, slotIndex } };
    dragRef.current = next;
    setDrag(next);
  }

  async function handleFinalize(dateIndex: number, slotIndex: number) {
    const date = poll!.dates[dateIndex];
    try {
      await finalizeSlot({
        pollId,
        userId,
        date,
        slotIndex,
        startTime: cellToEpochMs(poll!, date, slotIndex),
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't lock that time");
    }
  }

  const hoverKey = hover ? `${poll.dates[hover.dateIndex]}#${hover.slotIndex}` : null;
  const hoverNames = hoverKey ? (namesByCell.get(hoverKey) ?? []) : [];
  const missing = hoverKey
    ? results.respondents.filter((r) => !hoverNames.includes(r.name)).map((r) => r.name)
    : [];

  return (
    <div className="rounded-xl border border-neutral-200 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{poll.title}</p>
          <p className="text-xs text-neutral-500">
            {respondentCount} {respondentCount === 1 ? "person has" : "people have"} filled this in
            {poll.timeZone ? ` · ${poll.timeZone}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 rounded-lg bg-neutral-100 p-0.5 text-xs font-semibold">
          {(["me", "group"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`rounded-md px-2 py-1 ${
                mode === m ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"
              }`}
            >
              {m === "me" ? "My times" : "Group"}
            </button>
          ))}
        </div>
      </div>

      {poll.finalizedDate !== undefined && poll.finalizedSlotIndex !== undefined && (
        <div className="mt-2 flex items-center justify-between rounded-lg bg-blue-50 px-3 py-2 text-sm">
          <span className="font-semibold text-blue-800">
            🔒 {formatDateKey(poll.finalizedDate)} ·{" "}
            {formatSlotRange(poll, poll.finalizedSlotIndex)}
          </span>
          {isOwner && (
            <button
              onClick={() => unfinalize({ pollId, userId })}
              className="text-xs font-semibold text-blue-700 underline"
            >
              unlock
            </button>
          )}
        </div>
      )}

      {results.best.length > 0 && poll.finalizedDate === undefined && (
        <div className="mt-2 space-y-1 rounded-lg bg-green-50 px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-green-800">
            Best so far · {results.best[0].count}/{respondentCount} free
          </p>
          {results.best.map((b) => (
            <div key={`${b.date}#${b.startSlot}`} className="flex items-center justify-between">
              <span className="text-sm text-green-900">
                {formatDateKey(b.date)} ·{" "}
                {formatMinute(slotStartMinute(poll, b.startSlot))}–
                {formatMinute(slotStartMinute(poll, b.endSlot) + poll.slotMinutes)}
              </span>
              {isOwner && (
                <button
                  onClick={() => handleFinalize(poll.dates.indexOf(b.date), b.startSlot)}
                  className="text-xs font-semibold text-green-700 underline"
                >
                  lock it in
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <p className="mt-3 text-xs text-neutral-500">
        {mode === "me"
          ? "Drag across the grid to paint when you're free. Drag over painted cells to erase."
          : "Darker green means more people are free. Hover a cell to see who."}
      </p>

      <div
        className="mt-2 overflow-x-auto pb-1"
        style={{ touchAction: drag ? "none" : "auto" }}
        onPointerLeave={() => setHover(null)}
      >
        <div className="flex min-w-max select-none">
          {/* Time gutter */}
          <div className="sticky left-0 z-10 bg-white pr-1">
            <div className="h-10" />
            {Array.from({ length: slotCount }, (_, s) => {
              const minute = slotStartMinute(poll, s);
              const onHour = minute % 60 === 0;
              return (
                <div key={s} className="relative h-5 w-14">
                  {onHour && (
                    <span className="absolute -top-1.5 right-1 text-[10px] text-neutral-400">
                      {formatMinute(minute)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {poll.dates.map((date, dateIndex) => (
            <div key={date} className="w-16 shrink-0">
              <div className="h-10 text-center">
                <p className="text-[10px] font-semibold uppercase text-neutral-400">
                  {formatDateKey(date, { weekday: "short", month: undefined, day: undefined })}
                </p>
                <p className="text-xs font-semibold text-neutral-700">
                  {formatDateKey(date, { weekday: undefined })}
                </p>
              </div>
              <div className="border-l border-neutral-200">
                {Array.from({ length: slotCount }, (_, slotIndex) => {
                  const key = `${date}#${slotIndex}`;
                  const count = countByCell.get(key) ?? 0;
                  const painted = isPainted(dateIndex, slotIndex);
                  const onHour = slotStartMinute(poll, slotIndex) % 60 === 0;
                  const isFinal =
                    poll.finalizedDate === date && poll.finalizedSlotIndex === slotIndex;

                  const background =
                    mode === "group"
                      ? heatColor(count, maxCount)
                      : painted
                        ? "rgba(22, 163, 74, 0.85)"
                        : heatColor(count, maxCount) === "transparent"
                          ? "transparent"
                          : `rgba(22, 163, 74, ${0.08 + 0.14 * (count / Math.max(1, maxCount))})`;

                  return (
                    <div
                      key={slotIndex}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        startDrag(dateIndex, slotIndex);
                      }}
                      onPointerEnter={() => extendDrag(dateIndex, slotIndex)}
                      onDoubleClick={() => isOwner && handleFinalize(dateIndex, slotIndex)}
                      title={
                        mode === "group"
                          ? `${formatSlotRange(poll, slotIndex)} · ${count}/${respondentCount}`
                          : formatSlotRange(poll, slotIndex)
                      }
                      className={`h-5 border-r border-neutral-200 ${
                        onHour ? "border-t border-t-neutral-300" : "border-t border-t-neutral-100"
                      } ${isFinal ? "ring-2 ring-inset ring-blue-500" : ""} ${
                        mode === "me" ? "cursor-cell" : "cursor-default"
                      }`}
                      style={{ backgroundColor: background }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {hover && (
        <div className="mt-2 rounded-lg bg-neutral-50 px-3 py-2 text-xs">
          <p className="font-semibold text-neutral-700">
            {formatDateKey(poll.dates[hover.dateIndex])} ·{" "}
            {formatSlotRange(poll, hover.slotIndex)} — {hoverNames.length}/{respondentCount} free
          </p>
          {hoverNames.length > 0 && (
            <p className="text-green-700">✓ {hoverNames.join(", ")}</p>
          )}
          {missing.length > 0 && <p className="text-neutral-400">✗ {missing.join(", ")}</p>}
        </div>
      )}

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-3 flex items-center gap-3 border-t border-neutral-100 pt-2 text-xs">
        <button
          onClick={() => {
            setMine({});
            void clearMine({ pollId, userId });
          }}
          className="font-semibold text-neutral-500 underline"
        >
          Clear my times
        </button>
        {isOwner && (
          <button
            onClick={async () => {
              await deletePoll({ pollId, userId });
              onDeleted?.();
            }}
            className="font-semibold text-red-500 underline"
          >
            Delete poll
          </button>
        )}
        {isOwner && poll.finalizedDate === undefined && (
          <span className="ml-auto text-neutral-400">Double-click a cell to lock it in</span>
        )}
      </div>
    </div>
  );
}

function ordered(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a];
}
