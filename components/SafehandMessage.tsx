"use client";

import { MapLink, PlanBasics, type PlanBasicsData } from "@/components/PlanBasics";
import { NOT_AN_EMERGENCY_SERVICE, type SafehandLevel, setOffText, whatToDo } from "@/lib/safehand";
import { ago, clockTime, useNow } from "@/lib/clock";

export interface SafehandMessageProps {
  name: string;
  level: SafehandLevel;
  message?: string;
  location?: { lat: number; lng: number; at: number };
  plan?: PlanBasicsData & { stops: { label: string; timeLabel: string; placeName?: string }[] };
  /** Said in place of a location or plan that is missing, if it was meant to be there. */
  noLocation?: string;
  noPlan?: string;
}

/**
 * What the contact gets. The same component draws the preview and the real thing,
 * so nobody is shown one message and has another one sent.
 */
export function SafehandMessage(props: SafehandMessageProps) {
  const now = useNow(30_000);
  const { name, level, message, location, plan, noLocation, noPlan } = props;
  const distress = level === "distress";
  const heading = "text-xs font-semibold uppercase tracking-wide text-neutral-500";
  return (
    <div className="space-y-3 text-sm">
      <p className={`font-semibold ${distress ? "text-red-800" : "text-amber-900"}`}>
        {setOffText(level, name)}
      </p>
      <div>
        <p className={heading}>What to do</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          {whatToDo(level, name).map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="mt-2 rounded-lg bg-neutral-100 px-3 py-2 font-medium">
          {NOT_AN_EMERGENCY_SERVICE}
        </p>
      </div>
      {message && (
        <div>
          <p className={heading}>{name}’s message</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{message}</p>
        </div>
      )}
      {(location || noLocation) && (
        <div>
          <p className={heading}>Last known location</p>
          {location ? (
            <p className="mt-1">
              <MapLink lat={location.lat} lng={location.lng} />
              <br />
              Read {ago(location.at, now)}, at {clockTime(location.at, now)}. They may have moved since.
            </p>
          ) : (
            <p className="mt-1 text-neutral-600">{noLocation}</p>
          )}
        </div>
      )}
      {(plan || noPlan) && (
        <div>
          <p className={heading}>Their plan</p>
          {plan ? (
            <div className="mt-1">
              <PlanBasics plan={plan} />
              {plan.stops.length > 0 && (
                <ol className="mt-1 list-decimal pl-5 text-neutral-700">
                  {plan.stops.map((stop, i) => (
                    <li key={i}>
                      {stop.timeLabel && `${stop.timeLabel}: `}
                      {stop.label}
                      {stop.placeName && stop.placeName !== stop.label && ` (${stop.placeName})`}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ) : (
            <p className="mt-1 text-neutral-600">{noPlan}</p>
          )}
        </div>
      )}
    </div>
  );
}
