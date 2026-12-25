"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { errorText } from "@/lib/errorText";
import { readLocation } from "@/lib/readLocation";
import { AREA_RADII, MESSAGE_MAX_LENGTH, type SafehandLevel } from "@/lib/safehand";

export type SafehandRow = FunctionReturnType<typeof api.safehand.mine>[number];

interface SafehandFormProps {
  /** Changing this one. Absent when making a new one. */
  existing?: SafehandRow;
  /** The Notion a new one belongs to, if any, with its meeting point. */
  notion?: { _id: Id<"notions">; placeName: string; lat: number; lng: number };
  onDone: () => void;
}

const formatRadius = (meters: number) => (meters < 1000 ? `${meters} m` : `${meters / 1000} km`);

export function SafehandForm({ existing, notion, onDone }: SafehandFormProps) {
  const friends = useQuery(api.friends.list)?.friends;
  const create = useMutation(api.safehand.create);
  const update = useMutation(api.safehand.update);
  const inPlan = existing ? existing.notionId !== null : notion !== undefined;

  const [contactId, setContactId] = useState<string>(
    existing && existing.contactState !== "declined" ? existing.contactId : "",
  );
  const [trigger, setTrigger] = useState(existing?.trigger ?? "button");
  const [area, setArea] = useState(existing?.area);
  const [radius, setRadius] = useState(existing?.area?.radiusMeters ?? 500);
  const [level, setLevel] = useState<SafehandLevel>(existing?.level ?? "distress");
  const [sendLocation, setSendLocation] = useState(existing?.sendLocation ?? false);
  const [sendPlan, setSendPlan] = useState(existing?.sendPlan ?? inPlan);
  const [message, setMessage] = useState(existing?.message ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause, cause instanceof Error ? cause.message : undefined));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!contactId) throw new Error("Choose a contact first.");
    const settings = {
      contactId: contactId as Id<"users">,
      trigger,
      area: trigger === "area" && area ? { ...area, radiusMeters: radius } : undefined,
      level,
      sendLocation,
      sendPlan: inPlan && sendPlan,
      message: message.trim() || undefined,
    };
    if (existing) await update({ safehandId: existing._id, ...settings });
    else await create({ ...settings, notionId: notion?._id });
    onDone();
  }

  const legend = "text-sm font-semibold";
  const choice = (on: boolean) =>
    `flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${on ? "border-blue-600 bg-blue-50" : "border-neutral-300"}`;
  const secondary = "rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-semibold disabled:opacity-50";

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(save);
      }}
    >
      <div>
        <label htmlFor="safehand-contact" className={legend}>
          Who should be told?
        </label>
        <select
          id="safehand-contact"
          value={contactId}
          onChange={(event) => setContactId(event.target.value)}
          className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">Choose a friend</option>
          {friends?.map((friend) => (
            <option key={friend._id} value={friend._id}>
              {friend.name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-neutral-600">
          {friends?.length === 0
            ? "You have no friends in Rally yet. Add one first: your contact has to be a friend."
            : "They have to agree before you can turn this on. Pick someone who picks up the phone."}
        </p>
      </div>

      <fieldset className="space-y-2">
        <legend className={legend}>What sets it off?</legend>
        <label className={choice(trigger === "button")}>
          <input
            type="radio"
            name="trigger"
            checked={trigger === "button"}
            onChange={() => setTrigger("button")}
            className="mt-1"
          />
          <span>I don’t tap “I’m safe” by a time I choose</span>
        </label>
        <label className={choice(trigger === "area")}>
          <input
            type="radio"
            name="trigger"
            checked={trigger === "area"}
            onChange={() => setTrigger("area")}
            className="mt-1"
          />
          <span>
            I’m not back in an area by a time I choose
            <span className="block text-xs text-neutral-600">
              You tap “I’m back”, and Rally reads your location that one time to check.
            </span>
          </span>
        </label>
        {trigger === "area" && (
          <div className="rounded-xl bg-neutral-50 p-3 text-sm">
            <p>{area ? `✅ Back to: ${area.label ?? "the place you chose"}` : "Back to where?"}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const { lat, lng } = await readLocation();
                    setArea({ lat, lng, radiusMeters: radius, label: "where I set this up" });
                  })
                }
                className={secondary}
              >
                Where I am now
              </button>
              {notion && (
                <button
                  type="button"
                  onClick={() =>
                    setArea({
                      lat: notion.lat,
                      lng: notion.lng,
                      radiusMeters: radius,
                      label: notion.placeName,
                    })
                  }
                  className={secondary}
                >
                  {notion.placeName}
                </button>
              )}
            </div>
            <label className="mt-2 flex items-center gap-2 text-xs">
              Within
              <select
                value={radius}
                onChange={(event) => setRadius(Number(event.target.value))}
                className="rounded-lg border border-neutral-300 bg-white px-2 py-1"
              >
                {AREA_RADII.map((meters) => (
                  <option key={meters} value={meters}>
                    {formatRadius(meters)}
                  </option>
                ))}
              </select>
              of it
            </label>
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={legend}>How serious is it?</legend>
        <label className={choice(level === "alert")}>
          <input
            type="radio"
            name="level"
            checked={level === "alert"}
            onChange={() => setLevel("alert")}
            className="mt-1"
          />
          <span>
            <b>Alert:</b> something to check on
          </span>
        </label>
        <label className={choice(level === "distress")}>
          <input
            type="radio"
            name="level"
            checked={level === "distress"}
            onChange={() => setLevel("distress")}
            className="mt-1"
          />
          <span>
            <b>Distress:</b> something may be wrong. It tells them when to call emergency services.
          </span>
        </label>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={legend}>What should they get?</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={sendLocation}
            onChange={(event) => setSendLocation(event.target.checked)}
            className="mt-1"
          />
          <span>
            My last known location
            <span className="block text-xs text-neutral-600">
              Read only when you tap: as you turn it on, add time or update it. Rally does not follow
              you.
            </span>
          </span>
        </label>
        {inPlan && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={sendPlan}
              onChange={(event) => setSendPlan(event.target.checked)}
              className="mt-1"
            />
            <span>This plan: its place, times and trip steps</span>
          </label>
        )}
        <label className="block text-sm">
          A message
          <textarea
            value={message}
            maxLength={MESSAGE_MAX_LENGTH}
            onChange={(event) => setMessage(event.target.value)}
            rows={3}
            placeholder="Where you’re going, who you’re with, your car, who else to call"
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </label>
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || !contactId || (trigger === "area" && !area)}
          className="flex-1 rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
        >
          {busy ? "One moment…" : existing ? "Save" : "Save and ask them"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="flex-1 rounded-xl border border-neutral-300 py-2 font-semibold"
        >
          Back
        </button>
      </div>
    </form>
  );
}
