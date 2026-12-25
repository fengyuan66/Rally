"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { AvailabilityGrid } from "@/components/AvailabilityGrid";
import { clockTime } from "@/lib/clock";
import {
  MAX_POLL_DATES,
  SLOT_MINUTE_CHOICES,
  formatDateKey,
  formatMinute,
  isValidDateKey,
  upcomingDateKeys,
} from "@/lib/availability";

interface SchedulingPanelProps {
  notionId: Id<"notions">;
  /** Only for "is this mine?" comparisons in the grid — never sent to a mutation. */
  userId: Id<"users">;
}

type NotionOnlyProps = Pick<SchedulingPanelProps, "notionId">;

// Two layers, in order of commitment: paint a grid to find the overlap, then
// propose and pick concrete times. Locking a poll's winner drops a row into
// the quick-pick layer, so the two stay in step.
const LAYERS = [
  { id: "availability", label: "Availability" },
  { id: "picks", label: "Quick picks" },
] as const;
type LayerId = (typeof LAYERS)[number]["id"];

export function SchedulingPanel({ notionId, userId }: SchedulingPanelProps) {
  const [layer, setLayer] = useState<LayerId>("availability");

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Scheduling</h2>

      <div className="mt-2 flex gap-1 rounded-lg bg-neutral-100 p-0.5 text-sm font-semibold">
        {LAYERS.map((l) => (
          <button
            key={l.id}
            onClick={() => setLayer(l.id)}
            className={`flex-1 rounded-md px-3 py-1 ${
              layer === l.id ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>

      {layer === "availability" ? (
        <AvailabilityLayer notionId={notionId} userId={userId} />
      ) : (
        <QuickPickLayer notionId={notionId} />
      )}
    </div>
  );
}

function AvailabilityLayer({ notionId, userId }: SchedulingPanelProps) {
  const polls = useQuery(api.availability.listForNotion, { notionId });
  const [creating, setCreating] = useState(false);

  return (
    <div className="mt-3 space-y-3">
      {polls === undefined && <p className="text-sm text-neutral-400">Loading polls…</p>}

      {polls && polls.length === 0 && !creating && (
        <p className="text-sm text-neutral-500">
          No availability poll yet. Start one and everyone paints the hours they&apos;re free.
        </p>
      )}

      {creating ? (
        <NewPollForm
          notionId={notionId}
          onDone={() => setCreating(false)}
        />
      ) : (
        <button
          onClick={() => setCreating(true)}
          className="w-full rounded-xl bg-blue-600 py-2 text-sm font-semibold text-white"
        >
          + New availability poll
        </button>
      )}

      {polls?.map((poll) => (
        <AvailabilityGrid key={poll._id} pollId={poll._id} userId={userId} />
      ))}
    </div>
  );
}

const DEFAULT_START = 9 * 60;
const DEFAULT_END = 22 * 60;
const DATE_CHIP_COUNT = 14;

function NewPollForm({
  notionId,
  onDone,
}: NotionOnlyProps & { onDone: () => void }) {
  const createPoll = useMutation(api.availability.createPoll);

  const [title, setTitle] = useState("");
  const [chipDates] = useState(() => upcomingDateKeys(DATE_CHIP_COUNT));
  const [selected, setSelected] = useState<string[]>(() => upcomingDateKeys(3));
  const [extraDate, setExtraDate] = useState("");
  const [startMinute, setStartMinute] = useState(DEFAULT_START);
  const [endMinute, setEndMinute] = useState(DEFAULT_END);
  const [slotMinutes, setSlotMinutes] = useState<number>(30);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleDate(date: string) {
    setSelected((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date].sort(),
    );
  }

  function addExtraDate() {
    if (!isValidDateKey(extraDate)) return;
    setSelected((prev) => (prev.includes(extraDate) ? prev : [...prev, extraDate].sort()));
    setExtraDate("");
  }

  async function handleCreate() {
    setError(null);
    if (selected.length === 0) {
      setError("Pick at least one date.");
      return;
    }
    if (selected.length > MAX_POLL_DATES) {
      setError(`At most ${MAX_POLL_DATES} dates.`);
      return;
    }
    if (startMinute >= endMinute) {
      setError("The end time has to be after the start time.");
      return;
    }
    if ((endMinute - startMinute) % slotMinutes !== 0) {
      setError("That window doesn't divide evenly into slots — nudge the end time.");
      return;
    }

    setSaving(true);
    try {
      await createPoll({
        notionId,
        title,
        dates: selected,
        startMinute,
        endMinute,
        slotMinutes,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the poll");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl bg-neutral-50 p-3">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="What are we scheduling?"
        className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
      />

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Dates</p>
        <div className="mt-1 flex flex-wrap gap-1">
          {chipDates.map((date) => (
            <button
              key={date}
              onClick={() => toggleDate(date)}
              className={`rounded-lg px-2 py-1 text-xs font-semibold ${
                selected.includes(date)
                  ? "bg-blue-600 text-white"
                  : "bg-white text-neutral-600 ring-1 ring-neutral-300"
              }`}
            >
              {formatDateKey(date, { month: undefined })}
            </button>
          ))}
        </div>
        {selected.filter((d) => !chipDates.includes(d)).length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {selected
              .filter((d) => !chipDates.includes(d))
              .map((date) => (
                <button
                  key={date}
                  onClick={() => toggleDate(date)}
                  className="rounded-lg bg-blue-600 px-2 py-1 text-xs font-semibold text-white"
                >
                  {formatDateKey(date)} ✕
                </button>
              ))}
          </div>
        )}
        <div className="mt-2 flex gap-2">
          <input
            type="date"
            value={extraDate}
            onChange={(e) => setExtraDate(e.target.value)}
            className="flex-1 rounded-lg border border-neutral-300 px-2 py-1 text-sm"
          />
          <button
            onClick={addExtraDate}
            disabled={!isValidDateKey(extraDate)}
            className="rounded-lg border border-neutral-300 px-3 py-1 text-sm font-semibold text-neutral-700 disabled:opacity-40"
          >
            Add
          </button>
        </div>
      </div>

      <div className="flex gap-2">
        <label className="flex-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          From
          <MinuteSelect value={startMinute} onChange={setStartMinute} />
        </label>
        <label className="flex-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          To
          <MinuteSelect value={endMinute} onChange={setEndMinute} includeEndOfDay />
        </label>
        <label className="w-24 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Slots
          <select
            value={slotMinutes}
            onChange={(e) => setSlotMinutes(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-2 py-1 text-sm font-normal normal-case text-neutral-900"
          >
            {SLOT_MINUTE_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button
          onClick={onDone}
          className="flex-1 rounded-xl border border-neutral-300 py-2 text-sm font-semibold text-neutral-600"
        >
          Cancel
        </button>
        <button
          onClick={handleCreate}
          disabled={saving}
          className="flex-1 rounded-xl bg-blue-600 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {saving ? "Creating…" : "Create poll"}
        </button>
      </div>
    </div>
  );
}

function MinuteSelect({
  value,
  onChange,
  includeEndOfDay = false,
}: {
  value: number;
  onChange: (minute: number) => void;
  includeEndOfDay?: boolean;
}) {
  const options = Array.from({ length: includeEndOfDay ? 25 : 24 }, (_, h) => h * 60);
  return (
    <select
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="mt-1 w-full rounded-lg border border-neutral-300 px-2 py-1 text-sm font-normal normal-case text-neutral-900"
    >
      {options.map((m) => (
        <option key={m} value={m}>
          {m === 1440 ? "midnight" : formatMinute(m)}
        </option>
      ))}
    </select>
  );
}

function QuickPickLayer({ notionId }: NotionOnlyProps) {
  const slots = useQuery(api.schedule.listForNotion, { notionId });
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
      await proposeSlot({ notionId, label: label.trim(), startTime });
      setLabel("");
      setDatetime("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <p className="mt-3 text-sm text-neutral-600">Pick a time that works for you.</p>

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
                {clockTime(slot.startTime)} · {slot.pickCount}{" "}
                {slot.pickCount === 1 ? "pick" : "picks"}
              </p>
            </div>
            <button
              onClick={() => pickSlot({ slotId: slot._id })}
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
    </>
  );
}
