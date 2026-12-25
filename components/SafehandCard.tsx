"use client";

import Link from "next/link";
import { useState } from "react";
import { useConvexConnectionState, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { AlertsSettings, TestResult } from "@/components/AlertsSettings";
import { SafehandForm, type SafehandRow } from "@/components/SafehandForm";
import { SafehandMessage } from "@/components/SafehandMessage";
import { useCurrentUser } from "@/lib/currentUser";
import { errorText } from "@/lib/errorText";
import { readLocation } from "@/lib/readLocation";
import { ASK_MS, setOffLockScreen } from "@/lib/safehand";
import { ago, clockTime, countdown, useNow } from "@/lib/clock";

const MINUTE = 60_000;
const primary = "rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const secondary =
  "rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold disabled:opacity-50";

/** A date and time as the picker writes it, in this device's own time zone. */
function pickerValue(at: number): string {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);
}

/** Runs a tap and shows how it went. Nothing is called done until Rally's server says so. */
function useTaps() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  async function run(work: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setNote((await work()) ?? null);
    } catch (cause) {
      setError(errorText(cause, cause instanceof Error ? cause.message : undefined));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, note, run };
}

/** Can the contact be reached? Said plainly, with a way to try it. */
function ContactAlerts({ row, name }: { row: SafehandRow; name: string }) {
  const testContact = useMutation(api.safehand.testContact);
  const { busy, error, run } = useTaps();
  const [testId, setTestId] = useState<Id<"notifications"> | null>(null);
  const works = row.contactAlerts === "working";
  const words = {
    working: `${name} has alerts turned on. Rally can’t tell if their phone is silent, off or out of range, so send a test and ask them.`,
    failing: `The last alert to ${name} didn’t get through. They may not see your message in time.`,
    none: `${name} has no working alerts. They’d only see your message if they happened to open Rally. Ask them to turn alerts on in their Rally profile. On an iPhone, Rally has to be on their home screen first.`,
    server_off: `Alerts are off for all of Rally right now, so ${name} would only see your message if they happened to open Rally.`,
  };
  if (!row.contactAlerts) return null;
  return (
    <div
      className={`rounded-xl p-3 text-sm ${works ? "bg-neutral-50" : "border border-red-300 bg-red-50 text-red-900"}`}
    >
      <p>
        {works ? "🔔 " : "⚠️ "}
        {words[row.contactAlerts]}
      </p>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            setTestId(await testContact({ safehandId: row._id }));
          })
        }
        className={`${secondary} mt-2 text-neutral-900`}
      >
        Send {name} a test
      </button>
      {testId && <TestResult noticeId={testId} name={name} />}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

function Preview({ row, name }: { row: SafehandRow; name: string }) {
  const { user } = useCurrentUser();
  if (!user) return null;
  const on = row.state === "armed" || row.state === "asking";
  return (
    <details className="rounded-xl border border-neutral-200 p-3">
      <summary className="cursor-pointer text-sm font-semibold">See exactly what {name} gets</summary>
      <p className="mt-2 text-xs text-neutral-600">
        On their lock screen: “{setOffLockScreen(row.level, user.name)}” In Rally:
      </p>
      <div className="mt-2 rounded-lg bg-neutral-50 p-3">
        <SafehandMessage
          name={user.name}
          {...row.willSend}
          noLocation={
            row.sendLocation
              ? on
                ? "No location has been read, so none will be sent."
                : "Your location goes here. Rally reads it when you turn this on."
              : undefined
          }
          noPlan={row.sendPlan ? "You’re no longer in this plan, so it won’t be sent." : undefined}
        />
      </div>
    </details>
  );
}

function TurnOn({ row, name }: { row: SafehandRow; name: string }) {
  const arm = useMutation(api.safehand.arm);
  const { busy, error, run } = useTaps();
  const now = useNow(15_000);
  const [choice, setChoice] = useState<number | "custom">(60);
  const [custom, setCustom] = useState(() => pickerValue(Date.now() + 3 * 60 * MINUTE));
  const [accepted, setAccepted] = useState(false);
  const [noLocation, setNoLocation] = useState(false);
  const works = row.contactAlerts === "working";
  const dueFrom = (from: number) =>
    choice === "custom" ? new Date(custom).getTime() : from + choice * MINUTE;
  const due = dueFrom(now);

  async function turnOn(withLocation: boolean) {
    let location;
    if (withLocation) {
      try {
        location = await readLocation();
      } catch (cause) {
        setNoLocation(true);
        throw cause;
      }
    }
    await arm({
      safehandId: row._id,
      dueAt: dueFrom(Date.now()),
      location,
      acceptNoAlerts: accepted,
    });
  }

  return (
    <div className="space-y-3">
      <ContactAlerts row={row} name={name} />
      <div className="rounded-xl bg-neutral-50 p-3">
        <AlertsSettings />
        <p className="mt-2 text-xs text-neutral-600">
          Rally uses your own alerts to ask “Are you okay?”. Without them you’ll only see the question
          while Rally is open.
        </p>
      </div>
      <Preview row={row} name={name} />
      <div>
        <label htmlFor={`due-${row._id}`} className="text-sm font-semibold">
          {row.trigger === "area" ? "I’ll be back within" : "I’ll tap “I’m safe” within"}
        </label>
        <select
          id={`due-${row._id}`}
          value={choice}
          onChange={(event) =>
            setChoice(event.target.value === "custom" ? "custom" : Number(event.target.value))
          }
          className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
        >
          <option value={1}>1 minute (to try it out)</option>
          <option value={30}>30 minutes</option>
          <option value={60}>1 hour</option>
          <option value={120}>2 hours</option>
          <option value={240}>4 hours</option>
          <option value={480}>8 hours</option>
          <option value={1440}>24 hours</option>
          <option value="custom">A time I choose</option>
        </select>
        {choice === "custom" && (
          <input
            type="datetime-local"
            aria-label="Date and time"
            value={custom}
            min={pickerValue(now)}
            onChange={(event) => setCustom(event.target.value)}
            className="mt-2 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        )}
        {Number.isFinite(due) && (
          <p className="mt-1 text-xs text-neutral-600">
            At {clockTime(due, now)} Rally asks “Are you okay?”. If you don’t answer by{" "}
            {clockTime(due + ASK_MS, now)}, {name} is told.
          </p>
        )}
      </div>
      {!works && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(event) => setAccepted(event.target.checked)}
            className="mt-1"
          />
          I understand that {name} may not see it in time
        </label>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy || (!works && !accepted) || !Number.isFinite(due)}
          onClick={() => run(() => turnOn(row.sendLocation))}
          className={primary}
        >
          {busy ? "Turning on…" : "Turn it on"}
        </button>
        {noLocation && (
          <button
            disabled={busy || (!works && !accepted)}
            onClick={() => run(() => turnOn(false))}
            className={secondary}
          >
            Turn it on without my location
          </button>
        )}
      </div>
    </div>
  );
}

function Running({ row, name }: { row: SafehandRow; name: string }) {
  const now = useNow();
  const { isWebSocketConnected } = useConvexConnectionState();
  const imSafe = useMutation(api.safehand.imSafe);
  const confirmBack = useMutation(api.safehand.confirmBack);
  const extend = useMutation(api.safehand.extend);
  const updateLocation = useMutation(api.safehand.updateLocation);
  const cancel = useMutation(api.safehand.cancel);
  const { busy, error, note, run } = useTaps();
  const safehandId = row._id;
  const asking = row.state === "asking";
  const dueAt = row.dueAt ?? 0;
  const until = asking ? (row.askUntil ?? 0) : dueAt;

  async function addTime(minutes: number) {
    // Added to what is left, or counted from now when Rally is already asking.
    await extend({ safehandId, dueAt: Math.max(Date.now(), dueAt) + minutes * MINUTE });
    if (!row.sendLocation) return "Time added.";
    // Only now, because reading a location can be slow and the time must not wait.
    try {
      await updateLocation({ safehandId, location: await readLocation() });
      return "Time added, and your location updated.";
    } catch {
      return "Time added. Rally couldn’t read your location, so your contact would get the older one.";
    }
  }

  return (
    <div className="space-y-3">
      {!isWebSocketConnected && (
        <p role="alert" className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white">
          You’re offline. The timer is still running, and nothing you tap reaches Rally until you’re
          connected again.
        </p>
      )}
      <div className={`rounded-xl p-3 ${asking ? "bg-red-50" : "bg-green-50"}`}>
        <p className="text-sm font-semibold">
          {asking ? "Are you okay?" : row.trigger === "area" ? "It’s on. Be back in" : "It’s on. Tap “I’m safe” within"}
        </p>
        <p className="text-3xl font-bold tabular-nums">{countdown(until - now)}</p>
        <p className="text-xs text-neutral-700">
          {asking
            ? `If you don’t answer by ${clockTime(until, now)}, ${name} is told.`
            : `At ${clockTime(dueAt, now)} Rally asks “Are you okay?”. With no answer by ${clockTime(dueAt + ASK_MS, now)}, ${name} is told.`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {row.trigger === "area" && (
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const result = await confirmBack({ safehandId, location: await readLocation() });
                if (!result.back) {
                  return `You’re about ${result.distanceMeters} m from ${row.area?.label ?? "the place"}, so it’s still on. Add time, or tap “I’m safe” if you are.`;
                }
              })
            }
            className={primary}
          >
            I’m back
          </button>
        )}
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              await imSafe({ safehandId });
            })
          }
          className={primary}
        >
          {busy ? "Telling Rally…" : "I’m safe"}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {[15, 30, 60].map((minutes) => (
          <button
            key={minutes}
            disabled={busy}
            onClick={() => run(() => addTime(minutes))}
            className={secondary}
          >
            +{minutes === 60 ? "1 hour" : `${minutes} min`}
          </button>
        ))}
        {row.sendLocation && (
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await updateLocation({ safehandId, location: await readLocation() });
                return "Location updated.";
              })
            }
            className={secondary}
          >
            Update my location
          </button>
        )}
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              await cancel({ safehandId });
            })
          }
          className={`${secondary} text-red-700`}
        >
          Turn it off
        </button>
      </div>
      {row.sendLocation && (
        <p className="text-xs text-neutral-600">
          {row.willSend.location
            ? `Your last known location was read ${ago(row.willSend.location.at, now)}. Rally only knows where you were when you last tapped.`
            : "Rally has no location for you yet, so none would be sent."}
        </p>
      )}
      {note && (
        <p role="status" className="text-sm text-neutral-800">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {row.contactAlerts !== "working" && <ContactAlerts row={row} name={name} />}
      <Preview row={row} name={name} />
    </div>
  );
}

function statusOf(row: SafehandRow, name: string): string {
  if (row.state === "armed") return "On";
  if (row.state === "asking") return "Waiting for your answer";
  if (row.state === "set_off") return `Went off. ${name} was sent your message.`;
  if (row.contactState === "asked") return `Off. Waiting for ${name} to agree.`;
  if (row.contactState === "declined") return "Off. It has no contact, so it can’t protect you.";
  return `Off. ${name} agreed to be your contact.`;
}

/** One safehand: its state, and what can be done with it now. */
export function SafehandCard({ row, showPlan = false }: { row: SafehandRow; showPlan?: boolean }) {
  const discard = useMutation(api.safehand.discard);
  const { busy, error, run } = useTaps();
  const [editing, setEditing] = useState(false);
  const name = row.contact?.name ?? "your contact";
  const on = row.state === "armed" || row.state === "asking";
  const alarming = row.state === "asking" || row.state === "set_off" || row.contactState === "declined";

  return (
    <article
      className={`space-y-3 rounded-2xl border bg-white p-4 ${alarming ? "border-red-400" : on ? "border-green-500" : "border-neutral-200"}`}
    >
      <header>
        <h3 className="font-semibold">
          {row.level === "distress" ? "Distress" : "Alert"} to {name}
        </h3>
        {showPlan && row.notionTitle && (
          <p className="text-xs text-neutral-600">For the plan “{row.notionTitle}”</p>
        )}
        <p className={`text-sm ${alarming ? "font-semibold text-red-700" : "text-neutral-700"}`}>
          {statusOf(row, name)}
        </p>
      </header>

      {editing ? (
        <SafehandForm existing={row} onDone={() => setEditing(false)} />
      ) : row.state === "set_off" ? (
        row.incidentId && (
          <Link href={`/safehand/incident/${row.incidentId}`} className={`${primary} inline-block`}>
            See what was sent, or say you’re fine
          </Link>
        )
      ) : on ? (
        <Running row={row} name={name} />
      ) : (
        <>
          {row.contactState === "agreed" ? (
            <TurnOn row={row} name={name} />
          ) : (
            row.contactState === "asked" && <Preview row={row} name={name} />
          )}
          <div className="flex gap-2">
            <button onClick={() => setEditing(true)} className={secondary}>
              {row.contactState === "declined" ? "Choose another contact" : "Change it"}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await discard({ safehandId: row._id });
                })
              }
              className={secondary}
            >
              Delete
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </article>
  );
}
