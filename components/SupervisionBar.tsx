"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

/** How often a position is sent while sharing is on and Rally is open. */
const SEND_EVERY_MS = 30_000;

/**
 * On every page (app/layout.tsx), for two reasons: someone being supervised must
 * always see that they are, and their location has to keep going out whichever
 * part of Rally they look at. Shows nothing to everyone else.
 *
 * It is a strip above the page, not a badge on top of it, because every corner of
 * some page has a button in it. `--top-strip` is how tall it is: full-height pages
 * are that much shorter (tailwind.config.ts).
 */
export function SupervisionBar() {
  const followedBy = useQuery(api.supervision.followedBy);
  const record = useMutation(api.supervision.recordLocation);
  const pathname = usePathname();
  const [problem, setProblem] = useState(false);
  const strip = useRef<HTMLDivElement>(null);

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

  const shown = (followedBy ?? []).filter(
    // That page says all of this itself, except that sending is not working.
    (s) => pathname !== `/supervision/${s._id}` || (s.shareLocation && problem),
  );
  const isShown = shown.length > 0;
  useEffect(() => {
    const element = strip.current;
    if (!isShown || !element) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() =>
      root.setProperty("--top-strip", `${element.offsetHeight}px`),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.removeProperty("--top-strip");
    };
  }, [isShown]);

  if (!isShown) return null;
  return (
    <div ref={strip} className="sticky top-0 z-40">
      {shown.map((s) => {
        const cannotSend = s.shareLocation && problem;
        const alarming = s.late || cannotSend;
        return (
          <Link
            key={s._id}
            href={`/supervision/${s._id}`}
            className={`block truncate px-4 py-1.5 text-center text-xs font-semibold text-white ${
              alarming ? "bg-red-600" : "bg-neutral-900"
            }`}
          >
            {s.late
              ? `You’re late to report. Tell ${s.name} you’re OK`
              : cannotSend
                ? "Your browser won’t give Rally your location"
                : s.active
                  ? `👁 ${s.name} is following you${s.shareLocation ? " · 📍 location on" : ""}`
                  : `🏠 Home yet? Tell ${s.name} you’re safe`}
          </Link>
        );
      })}
    </div>
  );
}
