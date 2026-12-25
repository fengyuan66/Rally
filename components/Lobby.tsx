"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { InviteCard } from "@/components/InboxPanel";
import { LobbyFigure } from "@/components/LobbyFigure";
import { LobbyPlan } from "@/components/LobbyPlan";
import { LobbyRobot, READY as ROBOT_READY } from "@/components/LobbyRobot";
import {
  groupKey,
  LobbyGroup,
  LobbyRoom,
  LobbySpot,
  roughDistance,
} from "@/components/LobbyRoom";
import { LobbySheet } from "@/components/LobbySheet";
import { clockTime } from "@/lib/clock";
import { PartyInvite, PartyPanel } from "@/components/PartyPanel";
import { ProfileEditor } from "@/components/ProfileEditor";
import { listNames, MyHand, RaiseHand } from "@/components/RaiseHand";
import { isUnder18 } from "@/lib/age";
import { useCurrentUser } from "@/lib/currentUser";
import { errorText } from "@/lib/errorText";
import { openToById, VISIT_BEAT_MS } from "@/lib/lobby";
import { loadLobbyLocation, LobbyLocation, saveLobbyLocation } from "@/lib/lobbyLocation";
import { moodById } from "@/lib/moods";
import { PLACE_REGIONS } from "@/lib/placeRegions";
import {
  clampSearchRadius,
  DEFAULT_SEARCH_RADIUS_METERS,
  formatSearchRadius,
  MAX_SEARCH_RADIUS_METERS,
  MIN_SEARCH_RADIUS_METERS,
  SEARCH_RADIUS_STEP_METERS,
} from "@/lib/searchRadius";
import styles from "./Lobby.module.css";

type Scene = FunctionReturnType<typeof api.lobby.around>;
type SheetName = "hand" | "party" | "plan" | "area" | "profile";

/** How long a line such as "Maya raised a hand" stays up. */
const NEWS_LASTS_MS = 5_000;

/** Find out where the Lobby is for this person, then let them in. */
export function Lobby() {
  const [location, setLocation] = useState<LobbyLocation | null>(null);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    const saved = loadLobbyLocation();
    if (saved) return setLocation(saved);
    if (!navigator.geolocation) return setLost(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        setLocation({
          lat: coords.latitude,
          lng: coords.longitude,
          radiusMeters: DEFAULT_SEARCH_RADIUS_METERS,
        }),
      () => setLost(true),
      { maximumAge: 5 * 60_000, timeout: 10_000 },
    );
  }, []);

  function change(next: LobbyLocation) {
    saveLobbyLocation(next);
    setLocation(next);
  }

  if (location) return <LobbyInside location={location} onLocationChange={change} />;
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 bg-neutral-100 p-6 text-center">
      <LobbyFigure seed="rally-door" handUp={lost} />
      {lost ? (
        <>
          <p className="max-w-xs font-semibold">
            Rally can’t see where you are. Which city’s Lobby do you want?
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {PLACE_REGIONS.map(({ id, label, bounds }) => (
              <button
                key={id}
                onClick={() =>
                  change({
                    lat: (bounds.north + bounds.south) / 2,
                    lng: (bounds.east + bounds.west) / 2,
                    radiusMeters: MAX_SEARCH_RADIUS_METERS,
                  })
                }
                className="rounded-2xl bg-blue-600 px-5 py-3 font-semibold text-white"
              >
                {label}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="text-neutral-600">Finding the Lobby near you…</p>
      )}
      <Link href="/" className="text-sm text-neutral-500">
        ← map
      </Link>
    </main>
  );
}

/** Says who came and went since the last look, for a few seconds. */
function useNews(scene: Scene | undefined): string | null {
  const [news, setNews] = useState<string | null>(null);
  const known = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (!scene) return;
    const now = new Map(scene.groups.flatMap((g) => g.people.map((p) => [p._id as string, p.name])));
    const before = known.current;
    known.current = now;
    if (!before) return;
    const missing = (from: Map<string, string>, other: Map<string, string>) =>
      [...from].filter(([id]) => !other.has(id)).map(([, name]) => name);
    const came = missing(now, before);
    const left = missing(before, now);
    if (came.length > 0) setNews(`👋 ${listNames(came)} just raised a hand`);
    else if (left.length > 0) setNews(`${listNames(left)} left the Lobby`);
  }, [scene]);

  useEffect(() => {
    if (!news) return;
    const timer = setTimeout(() => setNews(null), NEWS_LASTS_MS);
    return () => clearTimeout(timer);
  }, [news]);
  return news;
}

/** While the Lobby is open without a hand up, others count one more person looking. */
function useVisit({ lat, lng }: LobbyLocation, looking: boolean) {
  const visit = useMutation(api.lobby.visit);
  const stopLooking = useMutation(api.lobby.stopLooking);
  useEffect(() => {
    if (!looking) return;
    const say = () => void visit({ lat, lng }).catch(() => {});
    say();
    const timer = setInterval(say, VISIT_BEAT_MS);
    return () => {
      clearInterval(timer);
      void stopLooking().catch(() => {});
    };
  }, [lat, lng, looking, visit, stopLooking]);
}

function LobbyInside({
  location,
  onLocationChange,
}: {
  location: LobbyLocation;
  onLocationChange: (location: LobbyLocation) => void;
}) {
  const { user, userId } = useCurrentUser();
  const latest = useQuery(api.lobby.around, location);
  // Changing how far to look must not empty the room for a moment.
  const lastScene = useRef<Scene | undefined>(undefined);
  if (latest) lastScene.current = latest;
  const scene = latest ?? lastScene.current;

  const hand = useQuery(api.statuses.mine);
  const parties = useQuery(api.parties.mine);
  const invites = useQuery(api.invites.mine);
  const lower = useMutation(api.statuses.lower);

  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [pickedKeys, setPickedKeys] = useState<Set<string>>(new Set());
  // Kept as they were when the plan was started, so nobody vanishes from it midway.
  const [guests, setGuests] = useState<LobbyGroup[]>([]);
  const [error, setError] = useState<string | null>(null);

  const news = useNews(latest);
  useVisit(location, hand !== undefined && !hand?.up);

  const close = () => setSheet(null);
  const groups = scene?.groups ?? [];
  const picked = groups.filter((group) => pickedKeys.has(groupKey(group)));
  const together = parties?.party?.people ?? (user ? [user] : []);
  const partyNames = together.filter((person) => person._id !== userId).map((p) => p.name);
  const waitingInvites = (invites?.length ?? 0) + (parties?.invites.length ?? 0);

  function togglePick(key: string) {
    setPickedKeys((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  function startPlan(withPeople: LobbyGroup[]) {
    setGuests(withPeople);
    setSheet("plan");
  }

  async function handleLower() {
    setError(null);
    try {
      await lower();
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <main className="flex h-[calc(100dvh-var(--top-strip,0px))] flex-col overflow-hidden">
      <header className="z-10 flex items-center gap-2 bg-white px-3 py-2 shadow">
        <Link href="/" className="px-1 py-2 text-sm text-neutral-500">
          ← map
        </Link>
        <h1 className="text-lg font-bold">Lobby</h1>
        <button
          onClick={() => setSheet("area")}
          className="ml-auto rounded-full border border-neutral-200 px-3 py-1.5 text-sm font-semibold"
        >
          📍 {formatSearchRadius(location.radiusMeters)}
        </button>
        <button
          onClick={() => setSheet("party")}
          className="rounded-full border border-neutral-200 px-3 py-1.5 text-sm font-semibold"
        >
          🎈 {parties?.party && parties.party.people.length > 1 ? `Party of ${parties.party.people.length}` : "Party"}
        </button>
      </header>

      <div className="relative min-h-0 flex-1">
        <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-4">
          {news && (
            <p className="rounded-full bg-neutral-900/90 px-4 py-2 text-sm font-semibold text-white shadow-lg">
              {news}
            </p>
          )}
        </div>

        <div className="h-full overflow-y-auto overscroll-contain">
          <LobbyRoom lookers={scene?.lookers ?? 0}>
            {waitingInvites > 0 && (
              <section aria-label="Someone is asking you" className="mx-auto w-full max-w-md px-4 pt-4">
                <ul className="space-y-2 rounded-2xl bg-white p-2 shadow-xl">
                  {parties?.invites.map((invite) => (
                    <PartyInvite key={invite.partyId} invite={invite} />
                  ))}
                  {invites?.map((invite) => (
                    <InviteCard key={invite._id} invite={invite} />
                  ))}
                </ul>
              </section>
            )}

            {scene === undefined && (
              <p className="p-8 text-center font-medium" style={{ color: "var(--ink)" }}>
                Opening the door…
              </p>
            )}

            {groups.length > 0 && (
              <ul className="mx-auto flex w-full max-w-5xl flex-wrap items-end justify-center gap-x-3 gap-y-5 px-3 pb-10 pt-5 sm:gap-x-8 sm:gap-y-8">
                {groups.map((group) => (
                  <LobbySpot
                    key={groupKey(group)}
                    group={group}
                    picked={pickedKeys.has(groupKey(group))}
                    onPick={() => togglePick(groupKey(group))}
                  />
                ))}
              </ul>
            )}

            {scene && groups.length === 0 && (
              <Quiet
                handUp={hand?.up === true}
                location={location}
                friendsOnly={isUnder18(user?.birthDate)}
                noBirthDate={user !== null && !user.birthDate}
                onAddBirthDate={() => setSheet("profile")}
                onLookFurther={() =>
                  onLocationChange({
                    ...location,
                    radiusMeters: clampSearchRadius(location.radiusMeters * 2),
                  })
                }
                onPlan={() => startPlan([])}
              />
            )}
          </LobbyRoom>
        </div>
      </div>

      <footer className="z-10 bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_16px_rgb(0_0_0/0.12)]">
        <div className="mx-auto max-w-2xl">
          {error && (
            <p role="alert" className="mb-2 text-sm text-red-600">
              {error}
            </p>
          )}
          {picked.length > 0 ? (
            <Picked
              groups={picked}
              onDrop={togglePick}
              onClear={() => setPickedKeys(new Set())}
              onPlan={() => startPlan(picked)}
            />
          ) : (
            <MyPlace
              hand={hand}
              together={together}
              onRaise={() => setSheet("hand")}
              onLower={handleLower}
              onPlan={() => startPlan([])}
            />
          )}
        </div>
      </footer>

      {sheet === "hand" && (
        <LobbySheet title={hand?.up ? "Change your hand" : "Raise your hand"} onClose={close}>
          <RaiseHand location={location} hand={hand ?? null} partyNames={partyNames} onDone={close} />
        </LobbySheet>
      )}
      {sheet === "party" && parties && (
        <LobbySheet title="Your party" onClose={close}>
          <PartyPanel parties={parties} />
        </LobbySheet>
      )}
      {sheet === "plan" && (
        <LobbySheet title={guests.length > 0 ? "Make a plan with them" : "Make a plan"} onClose={close}>
          <LobbyPlan
            location={location}
            guests={guests}
            onAsked={() => setPickedKeys(new Set())}
          />
        </LobbySheet>
      )}
      {sheet === "area" && (
        <LobbySheet title="How far to look" onClose={close}>
          <AreaPicker location={location} onChange={onLocationChange} />
        </LobbySheet>
      )}
      {sheet === "profile" && (
        <LobbySheet title="Your profile" onClose={close}>
          <ProfileEditor />
        </LobbySheet>
      )}
    </main>
  );
}

/** You, at the front of the room, and what your hand is doing. */
function MyPlace({
  hand,
  together,
  onRaise,
  onLower,
  onPlan,
}: {
  hand: MyHand | undefined;
  together: { _id: string; avatarSeed: string }[];
  onRaise: () => void;
  onLower: () => void;
  onPlan: () => void;
}) {
  const handUp = hand?.up === true;
  const mood = hand && moodById(hand.mood);
  const small =
    "whitespace-nowrap rounded-2xl border border-neutral-300 px-4 py-2.5 text-sm font-semibold";
  return (
    <div className="flex flex-wrap items-end gap-x-3">
      <div className="-mt-12 flex shrink-0 pl-2">
        {together.slice(0, 3).map((person) => (
          <span key={person._id} className="-ml-4 first:ml-0">
            <LobbyFigure seed={person.avatarSeed || person._id} handUp={handUp} className="h-24 w-16" />
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1 self-center">
        {hand === undefined ? (
          <p className="text-neutral-500">Loading…</p>
        ) : handUp ? (
          <>
            <p className="font-semibold">Your hand is up</p>
            <p className="line-clamp-3 text-sm text-neutral-600">
              {mood?.emoji} {hand.freeText || mood?.label} · open to {openToById(hand.openTo)!.short}
              {hand.expiresAt !== null && ` · until ${clockTime(hand.expiresAt)}`}
            </p>
          </>
        ) : (
          <p className="text-sm text-neutral-600">
            {hand?.loweredBy ? (
              <>
                Your hand is down because you’re in{" "}
                <Link href={`/notion/${hand.loweredBy._id}`} className="font-semibold underline">
                  {hand.loweredBy.title}
                </Link>
                . If that falls through, it goes back up.
              </>
            ) : (
              "You’re just looking. Until your hand is up, only friends can invite you."
            )}
          </p>
        )}
      </div>
      {hand !== undefined && (
        <div className="mt-2 flex w-full gap-2">
          {handUp ? (
            <>
              <button onClick={onRaise} className={`${small} flex-1`}>
                Change
              </button>
              <button onClick={onLower} className={`${small} flex-1`}>
                Lower
              </button>
            </>
          ) : (
            <button
              onClick={onRaise}
              className="flex-1 whitespace-nowrap rounded-2xl bg-blue-600 py-3 text-lg font-bold text-white"
            >
              ✋ Raise my hand
            </button>
          )}
          <button onClick={onPlan} className={`${small} ${handUp ? "flex-1" : ""}`}>
            Make a plan
          </button>
        </div>
      )}
    </div>
  );
}

/** The people tapped, with a little more about each, and what to do with them. */
function Picked({
  groups,
  onDrop,
  onClear,
  onPlan,
}: {
  groups: LobbyGroup[];
  onDrop: (key: string) => void;
  onClear: () => void;
  onPlan: () => void;
}) {
  return (
    <div>
      <ul className="max-h-40 space-y-2 overflow-y-auto">
        {groups.map((group) => (
          <li key={groupKey(group)} className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              {group.people.map((person) => (
                <PersonLine key={person._id} person={person} />
              ))}
              <p className="text-xs text-neutral-500">
                {roughDistance(group.distanceMeters)}
                {group.partyId && " · you ask a party together"}
              </p>
            </div>
            <button
              onClick={() => onDrop(groupKey(group))}
              aria-label={`Unpick ${listNames(group.people.map((person) => person.name))}`}
              className="h-9 w-9 shrink-0 rounded-full text-lg text-neutral-500 hover:bg-neutral-100"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        <button onClick={onPlan} className="flex-1 rounded-2xl bg-violet-600 py-3 font-bold text-white">
          Make a plan with them
        </button>
        <button
          onClick={onClear}
          className="rounded-2xl border border-neutral-300 px-4 text-sm font-semibold"
        >
          Clear
        </button>
      </div>
    </div>
  );
}

function PersonLine({ person }: { person: LobbyGroup["people"][number] }) {
  const block = useMutation(api.friends.block);
  const [asking, setAsking] = useState(false);
  return (
    <div className="text-sm">
      <span className="font-semibold">{person.name}</span>
      {person.isFriend && <span className="ml-1.5 text-xs font-semibold text-blue-700">friend</span>}
      {person.idVerified && <span className="ml-1.5 text-xs text-green-700">✓ ID checked</span>}
      {!person.isFriend && !asking && (
        <button onClick={() => setAsking(true)} className="ml-2 text-xs text-neutral-500 underline">
          Block
        </button>
      )}
      {person.blurb && <span className="block text-neutral-600">{person.blurb}</span>}
      {asking && (
        <span className="mt-1 flex flex-wrap items-center gap-2 rounded-lg bg-neutral-100 px-2 py-1.5">
          Never see each other again?
          <button
            onClick={() => void block({ userId: person._id })}
            className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white"
          >
            Block
          </button>
          <button onClick={() => setAsking(false)} className="text-xs font-semibold underline">
            Cancel
          </button>
        </span>
      )}
    </div>
  );
}

/** Nobody is around: say so, and keep a place in the queue. */
function Quiet({
  handUp,
  location,
  friendsOnly,
  noBirthDate,
  onAddBirthDate,
  onLookFurther,
  onPlan,
}: {
  handUp: boolean;
  location: LobbyLocation;
  friendsOnly: boolean;
  noBirthDate: boolean;
  onAddBirthDate: () => void;
  onLookFurther: () => void;
  onPlan: () => void;
}) {
  const button = "rounded-xl border border-neutral-300 px-4 py-2 text-sm font-semibold";
  const canLookFurther = location.radiusMeters < MAX_SEARCH_RADIUS_METERS;
  return (
    <div className="flex flex-1 flex-col items-center px-4 pb-14 pt-6">
      <div className="w-full max-w-md rounded-3xl bg-white p-5 text-center shadow-xl">
        <p className="text-lg font-bold">
          {handUp ? "You’re queueing in the Lobby" : "It’s quiet in here right now"}
        </p>
        <p className="mt-1 text-neutral-600">
          {handUp
            ? `Nobody else has a hand up within ${formatSearchRadius(location.radiusMeters)} yet, so you’re at the front. Anyone who turns up appears here the moment they do.`
            : `Nobody has a hand up within ${formatSearchRadius(location.radiusMeters)}. Raise yours and you hold a place in the queue, so the next person to walk in finds you.`}
        </p>
        {friendsOnly && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {noBirthDate ? (
              <>
                For now you only see friends here.{" "}
                <button onClick={onAddBirthDate} className="font-semibold underline">
                  Add your birth date
                </button>{" "}
                to meet new people.
              </>
            ) : (
              "Until you’re 18, you only see friends here, and only they see you."
            )}
          </p>
        )}
        {/* J6: the robot's suggestion for a quiet Lobby (components/LobbyRobot.tsx). */}
        {ROBOT_READY && (
          <LobbyRobot location={location} radiusMeters={location.radiusMeters} handUp={handUp} />
        )}
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {canLookFurther && (
            <button onClick={onLookFurther} className={button}>
              Look further out
            </button>
          )}
          <button onClick={onPlan} className={button}>
            Make a plan anyway
          </button>
        </div>
      </div>
      <div className={`mt-6 flex ${styles.ghost}`} aria-hidden="true">
        {["moss", "tide", "fern", "pebble"].map((seed) => (
          <LobbyFigure key={seed} seed={seed} handUp={false} className="h-20 w-14" />
        ))}
      </div>
    </div>
  );
}

function AreaPicker({
  location,
  onChange,
}: {
  location: LobbyLocation;
  onChange: (location: LobbyLocation) => void;
}) {
  const [radius, setRadius] = useState(location.radiusMeters);
  return (
    <div>
      <label htmlFor="lobby-radius" className="flex justify-between font-semibold">
        People within <output className="text-blue-700">{formatSearchRadius(radius)}</output>
      </label>
      <input
        id="lobby-radius"
        type="range"
        min={MIN_SEARCH_RADIUS_METERS}
        max={MAX_SEARCH_RADIUS_METERS}
        step={SEARCH_RADIUS_STEP_METERS}
        value={radius}
        onChange={(event) => setRadius(Number(event.target.value))}
        onPointerUp={() => onChange({ ...location, radiusMeters: radius })}
        onKeyUp={() => onChange({ ...location, radiusMeters: radius })}
        className="mt-3 w-full accent-blue-600"
      />
      <p className="mt-2 text-sm text-neutral-500">
        This is around where the map last had you. To look around somewhere else, move the blue pin on
        the map first.
      </p>
    </div>
  );
}
