"use client";

import { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { hashOf, LobbyFigure } from "@/components/LobbyFigure";
import { listNames } from "@/components/RaiseHand";
import { moodById } from "@/lib/moods";
import { whenById } from "@/lib/when";
import styles from "./Lobby.module.css";

export type LobbyGroup = FunctionReturnType<typeof api.lobby.around>["groups"][number];

/** A party keeps its key while people come and go; someone alone is their own. */
export function groupKey(group: LobbyGroup): string {
  return group.partyId ?? group.people[0]._id;
}

/** "About 1 km away", from the middle of an area, so never more exact than that. */
export function roughDistance(meters: number): string {
  if (meters < 700) return "close by";
  return `about ${meters < 1_500 ? 1 : Math.round(meters / 1000)} km away`;
}

/** The room itself: the wall, the door with people looking in, and the floor. */
export function LobbyRoom({
  lookers,
  children,
}: {
  lookers: number;
  children: ReactNode;
}) {
  const hour = new Date().getHours();
  const night = hour < 7 || hour >= 18;
  return (
    <div className={`${styles.room} ${night ? styles.night : ""} flex min-h-full flex-col`}>
      <div className={styles.wall}>
        <div className={styles.bulbs} aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            <span key={i} className={styles.bulb} />
          ))}
        </div>
        <div className={styles.door} aria-hidden="true">
          {Array.from({ length: Math.min(lookers, 4) }, (_, i) => (
            <span
              key={i}
              className={styles.shadowPerson}
              style={{ height: `${2.6 + ((i * 7) % 5) / 6}rem`, animationDelay: `-${i * 0.8}s` }}
            />
          ))}
        </div>
        <p
          className="absolute bottom-3 left-32 max-w-[7rem] text-sm font-medium leading-tight"
          style={{ color: "var(--ink)" }}
        >
          {lookers === 0
            ? "Nobody else looking around"
            : lookers === 1
              ? "1 person looking around"
              : `${lookers} people looking around`}
        </p>
        <div className={styles.window} aria-hidden="true">
          <div className={styles.orb} />
          <div className={styles.hills} />
        </div>
      </div>
      {children}
    </div>
  );
}

/** One person or party standing in the room. Tap to pick them for a plan. */
export function LobbySpot({
  group,
  picked,
  onPick,
}: {
  group: LobbyGroup;
  picked: boolean;
  onPick: () => void;
}) {
  const { people } = group;
  const key = groupKey(group);
  const mood = moodById(group.mood);
  const when = whenById(group.when)!;
  const names = listNames(people.map((person) => person.name));
  const words = group.freeText || mood?.label || "anything";

  return (
    <li
      className={`${styles.spot} max-w-full`}
      style={{ "--drift": `${(hashOf(key) % 5) * 0.4}rem` } as React.CSSProperties}
    >
      <button
        onClick={onPick}
        aria-pressed={picked}
        aria-label={`${names}${people.length > 1 ? ", together in a party" : ""}. ${words}, ${when.label.toLowerCase()}, ${roughDistance(group.distanceMeters)}.`}
        className={`${styles.arrive} relative flex max-w-full flex-col items-center rounded-3xl px-2 pb-2 pt-1 outline-offset-2 transition-colors ${
          picked ? "bg-white/40 ring-4 ring-white" : "hover:bg-white/15"
        }`}
      >
        <span className="relative mb-1 max-w-[11rem] rounded-2xl bg-white px-3 py-1.5 text-left text-sm leading-snug text-neutral-900 shadow-md">
          <span className="line-clamp-3 break-words">
            {mood?.emoji} {words}
          </span>
          <span className="block text-xs font-medium text-neutral-500">
            {when.emoji} {when.label}
          </span>
          <span className="absolute -bottom-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 bg-white" />
        </span>
        <span className="relative flex justify-center px-3">
          {people.length > 1 && <span className={styles.rug} />}
          {people.map((person) => (
            <span key={person._id} className="relative -mx-1.5">
              <LobbyFigure seed={person.avatarSeed || person._id} handUp />
            </span>
          ))}
        </span>
        <span className="mt-1 flex max-w-[13rem] flex-wrap justify-center gap-1">
          {people.map((person) => (
            <span
              key={person._id}
              className={`max-w-[9rem] truncate rounded-full px-2 py-0.5 text-xs font-semibold ${
                person.isFriend ? "bg-blue-600 text-white" : "bg-white text-neutral-800"
              }`}
            >
              {person.name}
            </span>
          ))}
        </span>
        {picked && (
          <span className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-green-600 text-sm font-bold text-white shadow">
            ✓
          </span>
        )}
      </button>
    </li>
  );
}
