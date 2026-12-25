"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

/** How often a position is sent while sharing is on and Rally is open. */
const SEND_EVERY_MS = 30_000;

/**
 * On every page (app/layout.tsx), for two reasons: someone being supervised must
 * always see that they are, and their location has to keep going out whichever
 * part of Rally they look at. Shows nothing to everyone else.
 */
export function SupervisionBar() {
  const followedBy = useQuery(api.supervision.followedBy);
  const record = useMutation(api.supervision.recordLocation);
  const pathname = usePathname();
  const [problem, setProblem] = useState(false);

  const sharing = JSON.stringify(
    (followedBy ?? []).filter((s) => s.shareLocation).map((s) => ({ id: s._id, startsAt: s.startsAt })),
  );
  useEffect(() => {
    const targets = JSON.parse(sharing) as { id: Id<"supervisions">; startsAt: number | null }[];
    setProblem(false);
    if (targets.length === 0) return;
    // Set once sharing is turned off, so a reading still on its way is dropped.
    let stopped = false;
    function tick() {
      const running = targets.filter((s) => (s.startsAt ?? 0) <= Date.now());
      if (running.length === 0) return;
      if (!navigator.geolocation) return setProblem(true);
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (stopped) return;
          setProblem(false);
          for (const { id } of running) {
            record({
              supervisionId: id,
              lat: coords.latitude,
              lng: coords.longitude,
              accuracyMeters: coords.accuracy,
              // Refused once it is over; the page finds out by itself.
            }).catch(() => {});
          }
        },
        () => {
          if (!stopped) setProblem(true);
        },
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
      );
    }
    tick();
    const timer = window.setInterval(tick, SEND_EVERY_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [sharing, record]);

  if (!followedBy || followedBy.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-50 flex flex-col items-start gap-1.5 px-3">
      {followedBy.map((s) => {
        const href = `/supervision/${s._id}`;
        const cannotSend = s.shareLocation && problem;
        // That page says all of this itself, except that sending is not working.
        if (pathname === href && !cannotSend) return null;
        const alarming = s.late || cannotSend;
        return (
          <Link
            key={s._id}
            href={href}
            className={`pointer-events-auto max-w-full truncate rounded-full px-4 py-2 text-xs font-semibold text-white shadow-lg ${
              alarming ? "bg-red-600" : "bg-neutral-900"
            }`}
          >
            {cannotSend
              ? "Your browser won’t give Rally your location"
              : s.late
                ? `You’re late to report. Tell ${s.name} you’re OK`
                : s.active
                  ? `👁 ${s.name} is following you${s.shareLocation ? " · 📍 location on" : ""}`
                  : `🏠 Home yet? Tell ${s.name} you’re safe`}
          </Link>
        );
      })}
    </div>
  );
}
