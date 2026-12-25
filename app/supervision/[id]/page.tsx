"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { use } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import {
  ago,
  clock,
  ConfirmButton,
  primary,
  ReportLog,
  secondary,
  Section,
  SupervisedControls,
  Supervision,
  SupervisionChat,
  useAct,
  useNow,
} from "@/components/SupervisionView";

const SupervisionMap = dynamic(() => import("@/components/SupervisionMap"), { ssr: false });

/** Older than this and a position is shown as old: about four missed updates. */
const OLD_POSITION_MS = 2 * 60_000;

/** One supervision: what the supervisor follows, or the supervised person's side. */
export default function SupervisionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const view = useQuery(api.supervision.get, { supervisionId: id });
  return (
    <main className="min-h-dvh bg-neutral-100 p-4 pb-20">
      <div className="mx-auto max-w-md">
        <Link href="/" className="text-sm text-neutral-500">
          ← map
        </Link>
        <div className="mt-2 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
          {view === undefined && <p className="text-neutral-500">Loading…</p>}
          {view === null && (
            <p className="text-sm text-neutral-600">There’s nothing here for you to follow.</p>
          )}
          {view?.role === "supervised" && (
            <>
              <h1 className="text-xl font-bold">Supervision</h1>
              <p className="mb-3 text-sm text-neutral-500">
                {view.endReason === "left" ? (
                  view.title
                ) : (
                  <Link href={`/notion/${view.notionId}`} className="underline">
                    {view.title}
                  </Link>
                )}
              </p>
              <SupervisedControls view={view} />
            </>
          )}
          {view?.role === "supervisor" && <Following view={view} />}
        </div>
      </div>
    </main>
  );
}

function Following({ view }: { view: Supervision }) {
  const answer = useMutation(api.supervision.answer);
  const stop = useMutation(api.supervision.stop);
  const { busy, act, problem } = useAct();
  const supervisionId = view._id;
  const name = view.otherName ?? "your friend";

  if (view.state === "asked" || view.state === "accepted") {
    return (
      <div className="space-y-3">
        <h1 className="text-xl font-bold">
          {view.state === "asked" ? `${name} asks you to follow along` : `You’ll follow ${name}`}
        </h1>
        <p className="text-sm">
          <span className="font-semibold">{view.title}</span>
          {view.startsAt !== null && ` · ${clock(view.startsAt)}`}
        </p>
        <p className="text-sm text-neutral-600">
          {view.state === "asked"
            ? `If you say yes and ${name} starts it, you’ll see their plan and their reports, and you’ll get an alert if a report is late. Only say yes if you can check your messages while they’re out.`
            : `${name} hasn’t started yet. You’ll get a notice when they do.`}
        </p>
        <div className="flex gap-2">
          {view.state === "asked" ? (
            <>
              <button
                disabled={busy}
                onClick={() => act(() => answer({ supervisionId, yes: true }))}
                className={primary}
              >
                Yes, I’ll follow along
              </button>
              <button
                disabled={busy}
                onClick={() => act(() => answer({ supervisionId, yes: false }))}
                className={secondary}
              >
                No, I can’t
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => act(() => stop({ supervisionId }))} className={secondary}>
              I can’t any more
            </button>
          )}
        </div>
        {problem}
      </div>
    );
  }

  const isOn = view.state === "active";
  if (!isOn && view.homeSafeUntil === null) {
    return (
      <>
        <h1 className="text-xl font-bold">Supervision has ended</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {view.title}. You no longer get updates about it.
        </p>
      </>
    );
  }

  const homeSafe = view.reports.some((r) => r.kind === "home_safe" && r.state === "made");
  const late = view.reports.some((r) => r.late);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">
          {isOn ? `Following ${name}` : homeSafe ? `${name} is home safe` : `${name}’s plan is over`}
        </h1>
        <p className="text-sm text-neutral-600">{view.title}</p>
        {!isOn && !homeSafe && (
          <p className="mt-1 text-sm text-neutral-600">
            {view.endReason === "left" ? `${name} left the plan. ` : ""}Supervision ended
            {view.endedAt !== null && ` at ${clock(view.endedAt)}`}. {name} can still tell you they’re
            home safe until {clock(view.homeSafeUntil!)}.
          </p>
        )}
      </div>
      {late && (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
          <p className="text-sm font-semibold">{name} is late to report.</p>
          <p className="mt-1 text-sm">
            It may just be forgotten. Message or call {name}. If you can’t reach them and you’re
            worried, call the emergency services. Rally doesn’t contact anyone for you.
          </p>
        </div>
      )}
      <Section title="Reports">
        <ReportLog view={view} />
      </Section>
      {view.plan && <PlanAndLocation view={view} plan={view.plan} name={name} />}
      <Section title={`Chat with ${name}`}>
        <SupervisionChat view={view} />
      </Section>
      {isOn && (
        <ConfirmButton
          label="Stop following"
          question={`Stop following? ${name} will be told that you’re no longer watching.`}
          yes="Stop following"
          busy={busy}
          onConfirm={() => void act(() => stop({ supervisionId }))}
        />
      )}
      {problem}
    </div>
  );
}

function PlanAndLocation(props: {
  view: Supervision;
  plan: NonNullable<Supervision["plan"]>;
  name: string;
}) {
  const { view, plan, name } = props;
  const location = useQuery(
    api.supervision.location,
    view.shareLocation ? { supervisionId: view._id } : "skip",
  );
  const now = useNow();
  const age = location ? ago(location.recordedAt, now) : "";
  const old = !!location && now - location.recordedAt > OLD_POSITION_MS;
  return (
    <>
      <Section title="Location">
        <SupervisionMap
          plan={plan}
          person={location ? { name, lat: location.lat, lng: location.lng, old, age } : null}
        />
        <p className={`mt-1.5 text-sm ${old ? "font-semibold text-amber-700" : "text-neutral-600"}`}>
          {!view.shareLocation
            ? `${name} isn’t sharing their location. The map shows the plan.`
            : !location
              ? view.startsAt !== null && view.startsAt > now
                ? `${name}’s location starts with the plan, at ${clock(view.startsAt)}.`
                : `Waiting for ${name}’s first position.`
              : `${old ? "Old position, not live: " : "Last position "}${age}, at ${clock(location.recordedAt)}${
                  location.accuracyMeters !== null
                    ? `, within about ${Math.max(1, Math.round(location.accuracyMeters))}\u00a0m`
                    : ""
                }.`}
        </p>
        {view.shareLocation && (
          <p className="text-xs text-neutral-500">
            It only updates while {name} has Rally open. An old position doesn’t have to mean trouble.
          </p>
        )}
      </Section>
      <Section title="The plan">
        <p className="text-sm font-medium">📍 {plan.placeName}</p>
        {plan.placeAddress && <p className="text-sm text-neutral-600">{plan.placeAddress}</p>}
        <p className="text-sm text-neutral-600">
          🕒 {view.startsAt !== null ? clock(view.startsAt) : "No start time set"}
          {view.hasEndTime && view.overAt !== null ? ` to ${clock(view.overAt)}` : ""}
        </p>
        {plan.stops.length > 0 && (
          <ol className="mt-1.5 space-y-0.5 text-sm">
            {plan.stops.map((stop, i) => (
              <li key={stop._id}>
                {i + 1}. {stop.label}
                <span className="text-neutral-500">
                  {stop.timeLabel && ` · ${stop.timeLabel}`}
                  {stop.placeName && ` · ${stop.placeName}`}
                </span>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-1.5 text-sm text-neutral-600">👥 {plan.going.join(", ")}</p>
      </Section>
    </>
  );
}
