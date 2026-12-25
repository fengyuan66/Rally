"use client";

import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { errorText } from "@/lib/errorText";

// Supervision, shared by the room's Safety tab and the page at /supervision/<id>.

export type Supervision = NonNullable<FunctionReturnType<typeof api.supervision.get>>;
type ReportKind = Supervision["reports"][number]["kind"];

const REPORTS: { kind: ReportKind; emoji: string; label: string }[] = [
  { kind: "arrived", emoji: "📍", label: "Arrived" },
  { kind: "moving_on", emoji: "➡️", label: "Moving on" },
  { kind: "heading_home", emoji: "🚶", label: "Heading home" },
  { kind: "home_safe", emoji: "🏠", label: "Home safe" },
];
const aboutStop = (kind: ReportKind) => kind === "arrived" || kind === "moving_on";

export const primary =
  "rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50";
export const secondary =
  "rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
const heading = "text-xs font-semibold uppercase tracking-wide text-neutral-500";
const field = "w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm";

/** The time now, kept fresh so that "5 min ago" never goes stale on screen. */
export function useNow(everyMs = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** "3:05 PM", with the day when it is not today. */
export function clock(ms: number): string {
  const time = new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (new Date(ms).toDateString() === new Date().toDateString()) return time;
  const day = new Date(ms).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

export function ago(ms: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - ms) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min ago`;
}

/** Runs one server call at a time and keeps the reason if it is refused. */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function act(work: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (cause) {
      setError(errorText(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const problem = error && (
    <p role="alert" className="text-sm text-red-600">
      {error}
    </p>
  );
  return { busy, act, problem };
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className={heading}>{title}</h3>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

/** A button that asks once more before it acts. */
export function ConfirmButton(props: {
  label: string;
  question: string;
  yes: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        onClick={() => setAsking(true)}
        className="w-full rounded-lg border border-red-300 bg-white py-2 text-sm font-semibold text-red-600"
      >
        {props.label}
      </button>
    );
  }
  return (
    <div className="rounded-lg bg-red-50 p-3">
      <p className="text-sm text-red-800">{props.question}</p>
      <div className="mt-2 flex gap-2">
        <button
          disabled={props.busy}
          onClick={props.onConfirm}
          className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {props.yes}
        </button>
        <button disabled={props.busy} onClick={() => setAsking(false)} className={secondary}>
          Keep it on
        </button>
      </div>
    </div>
  );
}

/** What was reported, and what is due. The supervised person can take a time back. */
export function ReportLog({ view }: { view: Supervision }) {
  const clearDue = useMutation(api.supervision.clearDue);
  const { busy, act, problem } = useAct();
  if (view.reports.length === 0) return <p className="text-sm text-neutral-500">Nothing yet.</p>;
  return (
    <>
      <ul className="space-y-1.5">
        {view.reports.map((report) => {
          const { emoji, label } = REPORTS.find((r) => r.kind === report.kind)!;
          const place = aboutStop(report.kind) ? (report.stopName ?? view.plan?.placeName) : null;
          return (
            <li key={report._id} className="flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0">
                {emoji} <span className="font-medium">{label}</span>
                {place && <span className="text-neutral-500"> · {place}</span>}
              </span>
              <span
                className={`shrink-0 text-xs ${report.late ? "font-semibold text-red-600" : "text-neutral-500"}`}
              >
                {report.madeAt !== null && clock(report.madeAt)}
                {report.state === "due" && `due ${clock(report.dueAt!)}`}
                {report.state === "late" &&
                  (report.late ? `late, was due ${clock(report.dueAt!)}` : `missed, due ${clock(report.dueAt!)}`)}
                {report.state === "due" && view.role === "supervised" && (
                  <button
                    disabled={busy}
                    onClick={() => act(() => clearDue({ reportId: report._id }))}
                    aria-label={`Remove the time for ${label}`}
                    className="ml-1.5 underline disabled:opacity-50"
                  >
                    remove
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {problem}
    </>
  );
}

/** The private chat between the two. */
export function SupervisionChat({ view }: { view: Supervision }) {
  const messages = useQuery(api.supervision.messages, { supervisionId: view._id });
  const send = useMutation(api.supervision.sendMessage);
  const { busy, act, problem } = useAct();
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const count = messages?.length ?? 0;
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [count]);

  async function handleSend(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    if (await act(() => send({ supervisionId: view._id, body: draft }))) setDraft("");
  }

  return (
    <>
      <div ref={listRef} className="max-h-64 min-h-20 space-y-1.5 overflow-y-auto rounded-xl bg-neutral-50 p-3">
        {count === 0 && (
          <p className="text-sm text-neutral-500">Only you and {view.otherName} can read this.</p>
        )}
        {messages?.map((message) => (
          <div key={message._id} className={message.mine ? "text-right" : ""}>
            <p
              title={clock(message.createdAt)}
              className={`inline-block max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-1.5 text-left text-sm ${
                message.mine ? "bg-blue-600 text-white" : "bg-white shadow-sm"
              }`}
            >
              {message.body}
            </p>
          </div>
        ))}
      </div>
      {view.state === "active" && (
        <form onSubmit={handleSend} className="mt-2 flex gap-2">
          <input
            value={draft}
            maxLength={1000}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={`Message ${view.otherName}`}
            aria-label={`Message ${view.otherName}`}
            className={field}
          />
          <button type="submit" disabled={busy || !draft.trim()} className={primary}>
            Send
          </button>
        </form>
      )}
      {problem}
    </>
  );
}

function StopSelect(props: {
  view: Supervision;
  value: string;
  onChange: (value: string) => void;
}) {
  const { plan } = props.view;
  if (!plan || plan.stops.length === 0) return null;
  return (
    <label className="block text-xs text-neutral-500">
      Where
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)} className={field}>
        <option value="">{plan.placeName}</option>
        {plan.stops.map((stop) => (
          <option key={stop._id} value={stop._id}>
            {stop.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A stop someone else has since removed counts as the main place. */
const stopId = (view: Supervision, kind: ReportKind, chosen: string) =>
  aboutStop(kind) ? view.plan?.stops.find((stop) => stop._id === chosen)?._id : undefined;

function ReportButtons({ view }: { view: Supervision }) {
  const report = useMutation(api.supervision.report);
  const { busy, act, problem } = useAct();
  const [stop, setStop] = useState("");
  return (
    <div className="space-y-2">
      <StopSelect view={view} value={stop} onChange={setStop} />
      <div className="grid grid-cols-2 gap-2">
        {REPORTS.map(({ kind, emoji, label }) => (
          <button
            key={kind}
            disabled={busy}
            onClick={() =>
              act(() =>
                report({ supervisionId: view._id, kind, tripItemId: stopId(view, kind, stop) }),
              )
            }
            className="rounded-xl border border-neutral-300 bg-white py-3 text-sm font-semibold hover:bg-neutral-50 disabled:opacity-50"
          >
            {emoji} {label}
          </button>
        ))}
      </div>
      {problem}
    </div>
  );
}

/** epoch ms → the local wall-clock string a `datetime-local` input wants. */
function toLocalInput(ms: number): string {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function DueForm({ view }: { view: Supervision }) {
  const setDue = useMutation(api.supervision.setDue);
  const { busy, act, problem } = useAct();
  const [kind, setKind] = useState<ReportKind>("arrived");
  const [stop, setStop] = useState("");
  const [time, setTime] = useState(() => toLocalInput(Date.now() + 60 * 60_000));
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-blue-700">
        Set when a report is due
      </summary>
      <form
        className="mt-2 space-y-2 rounded-xl bg-neutral-50 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void act(() =>
            setDue({
              supervisionId: view._id,
              kind,
              dueAt: new Date(time).getTime(),
              tripItemId: stopId(view, kind, stop),
            }),
          );
        }}
      >
        <p className="text-xs text-neutral-600">
          If you haven’t reported by then, {view.otherName} gets an alert. This works with your
          location off and Rally closed.
        </p>
        <label className="block text-xs text-neutral-500">
          Report
          <select value={kind} onChange={(e) => setKind(e.target.value as ReportKind)} className={field}>
            {REPORTS.map((r) => (
              <option key={r.kind} value={r.kind}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {aboutStop(kind) && <StopSelect view={view} value={stop} onChange={setStop} />}
        <label className="block text-xs text-neutral-500">
          Due by
          <input
            type="datetime-local"
            required
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className={field}
          />
        </label>
        <button type="submit" disabled={busy || !time} className={primary}>
          Set time
        </button>
        {problem}
      </form>
    </details>
  );
}

function LocationToggle({ view }: { view: Supervision }) {
  const setShare = useMutation(api.supervision.setShareLocation);
  const { busy, act, problem } = useAct();
  const now = useNow();
  const waits = view.startsAt !== null && view.startsAt > now;
  return (
    <div>
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        Share my location with {view.otherName}
        <input
          type="checkbox"
          role="switch"
          checked={view.shareLocation}
          disabled={busy}
          onChange={(event) => {
            const share = event.target.checked;
            void act(() => setShare({ supervisionId: view._id, share }));
          }}
          className="h-5 w-5 shrink-0 accent-blue-600"
        />
      </label>
      <p className="mt-1 text-xs text-neutral-500">
        {view.shareLocation
          ? waits
            ? `It starts at ${clock(view.startsAt!)}, when the plan does.`
            : `Only ${view.otherName} sees it.`
          : "It’s off."}{" "}
        The website can only send it while Rally is open on your screen, not when your phone is
        locked. It stops when supervision or the plan ends. Rally deletes it after 60 days.
      </p>
      {problem}
    </div>
  );
}

function WhatIsShared({ name, future }: { name: string; future?: boolean }) {
  return (
    <p className="text-sm text-neutral-600">
      {name} {future ? "will see" : "sees"} the place and times, the trip stops, the first names of
      who’s going, your reports, and a chat with just the two of you. They don’t see the group chat
      or anyone else’s location.
    </p>
  );
}

/** Everything the supervised person sees and can do, in whatever state it is. */
export function SupervisedControls({ view }: { view: Supervision }) {
  const start = useMutation(api.supervision.start);
  const stop = useMutation(api.supervision.stop);
  const report = useMutation(api.supervision.report);
  const { busy, act, problem } = useAct();
  const supervisionId: Id<"supervisions"> = view._id;
  const name = view.otherName ?? "Your friend";

  if (view.state === "asked" || view.state === "accepted") {
    const accepted = view.state === "accepted";
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium">
          {accepted
            ? `${name} said yes. Nothing is shared until you start.`
            : `You asked ${name}. Waiting for their answer.`}
        </p>
        <WhatIsShared name={name} future />
        <div className="flex gap-2">
          {accepted && (
            <button disabled={busy} onClick={() => act(() => start({ supervisionId }))} className={primary}>
              Start supervision
            </button>
          )}
          <button disabled={busy} onClick={() => act(() => stop({ supervisionId }))} className={secondary}>
            Cancel
          </button>
        </div>
        {problem}
      </div>
    );
  }

  if (view.state === "active") {
    const late = view.reports.some((r) => r.late);
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-emerald-50 p-3">
          <p className="text-sm font-semibold text-emerald-900">
            Supervision is on. {name} is following along.
          </p>
          <div className="mt-1">
            <WhatIsShared name={name} />
          </div>
          <p className="mt-1 text-sm text-neutral-600">
            Your location is {view.shareLocation ? "shared" : "not shared"}.
            {view.overAt !== null &&
              (view.hasEndTime
                ? ` Supervision ends with the plan, at ${clock(view.overAt)}.`
                : ` The plan has no end time, so supervision ends when it’s closed, or at ${clock(view.overAt)}.`)}
          </p>
        </div>
        {late && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">
            A report is late and {name} has been told. If you’re OK, tap a report now.
          </p>
        )}
        <Section title={`Tell ${name}`}>
          <ReportButtons view={view} />
        </Section>
        <DueForm view={view} />
        <Section title="Reports">
          <ReportLog view={view} />
        </Section>
        <Section title="Location">
          <LocationToggle view={view} />
        </Section>
        <Section title={`Chat with ${name}`}>
          <SupervisionChat view={view} />
        </Section>
        <ConfirmButton
          label="Stop supervision"
          question={`Stop now? ${name} will be told and will no longer see anything.`}
          yes="Stop"
          busy={busy}
          onConfirm={() => void act(() => stop({ supervisionId }))}
        />
        {problem}
      </div>
    );
  }

  if (view.homeSafeUntil !== null) {
    const homeSafe = view.reports.some((r) => r.kind === "home_safe" && r.state === "made");
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium">
          {view.endReason === "left" ? "You left the plan" : "The plan is over"}, so supervision has
          ended. Your location is no longer shared.
        </p>
        {homeSafe ? (
          <p className="text-sm text-emerald-700">{name} knows you’re home safe.</p>
        ) : (
          <>
            <button
              disabled={busy}
              onClick={() => act(() => report({ supervisionId, kind: "home_safe" }))}
              className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              🏠 I’m home safe
            </button>
            <p className="text-xs text-neutral-500">
              You can still tell {name} until {clock(view.homeSafeUntil)}.
            </p>
          </>
        )}
        {problem}
        <Section title="Reports">
          <ReportLog view={view} />
        </Section>
      </div>
    );
  }

  return (
    <p className="text-sm text-neutral-600">
      {view.state === "declined"
        ? `${name} can’t follow along this time.`
        : "Supervision has ended. Nobody is following you."}
    </p>
  );
}
