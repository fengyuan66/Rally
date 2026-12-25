"use client";

import { useEffect, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { MOODS, MoodId } from "@/lib/moods";
import { useCurrentUser } from "@/lib/currentUser";
import { PickedPlace, PlacePicker } from "@/components/PlacePicker";
import { InviteFriends } from "@/components/InviteFriends";
import { InviteShare } from "@/components/InviteShare";
import {
  DEFAULT_MEMBER_CAP,
  HOUSE_RULES_MAX_LENGTH,
  MEMBER_CAP_MAX,
  MEMBER_CAP_MIN,
  MIN_JOIN_PASSWORD_LENGTH,
  MIN_YESES_MIN,
  clampMemberCap,
  isValidHouseRules,
  isValidJoinPassword,
  leaveInMinutesFor,
} from "@/lib/notionJoin";
import { haversineMeters, roughArea } from "@/convex/geo";
import { errorText } from "@/lib/errorText";
import type { MeetingPlacePick } from "@/components/RallyMap";

type NotionVisibility = "private" | "public" | "business";

/** Money for people, not machines: 4900 → "$49". */
function formatPrice(cents: number): string {
  return `$${(cents / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

interface CreateNotionProps {
  location: { lat: number; lng: number } | null;
  /** A point the user clicked on the map, in the map's own picker mode. */
  meetingPlace?: MeetingPlacePick | null;
  pickingMeetingPlace?: boolean;
  /** Omit where there is no map to click on, such as the Lobby. */
  onToggleMeetingPlacePicker?: () => void;
  /** Inside something that already has a frame and scrolls. */
  embedded?: boolean;
  submitLabel?: string;
  /** The vibe picked to begin with. */
  startMood?: MoodId;
  /** Called once the Notion exists, in place of the share step. */
  onCreated?: (notionId: Id<"notions">, title: string) => void | Promise<void>;
}

/** How long people get to answer, in minutes. "custom" is a time the owner picks. */
const ANSWER_WITHIN = [
  { value: "30", label: "in 30 minutes" },
  { value: "60", label: "in 1 hour" },
  { value: "180", label: "in 3 hours" },
  { value: "1440", label: "this time tomorrow" },
  { value: "custom", label: "at a time I pick" },
] as const;
type AnswerWithin = (typeof ANSWER_WITHIN)[number]["value"];

/**
 * The walk is timed from where the maker is, and everyone sees the plan. A round
 * number does not give away how far from the place they are.
 */
const WALK_ROUNDED_TO_MINUTES = 5;

/**
 * The RALLY flow from plan.md section 1: a user builds a Notion by hand, sets
 * the type, the cap, the place, and the time, and then invites people to it.
 * The invite step is shown here rather than in the room, because the whole
 * point of the flow is to leave with a link in hand.
 */
export function CreateNotion({
  location,
  meetingPlace,
  pickingMeetingPlace = false,
  onToggleMeetingPlacePicker,
  embedded = false,
  submitLabel = "Create Notion",
  startMood = "surprise",
  onCreated,
}: CreateNotionProps) {
  const router = useRouter();
  // The creator is the signed-in user: `notions.create` takes it from ctx.auth,
  // and this read is only to disable the Public option before the round trip.
  const { user } = useCurrentUser();
  const createNotion = useMutation(api.notions.create);
  const createSponsored = useAction(api.sponsorship.createSponsored);
  const sponsorship = useQuery(api.sponsorship.pricing, {});
  const getWalkingRoute = useAction(api.walking.route);

  const [title, setTitle] = useState("");
  const [blurb, setBlurb] = useState("");
  const [mood, setMood] = useState<MoodId>(startMood);
  const [place, setPlace] = useState<PickedPlace | null>(null);
  const [type, setType] = useState<NotionVisibility>("private");
  const [businessName, setBusinessName] = useState("");
  const [capped, setCapped] = useState(true);
  const [memberCap, setMemberCap] = useState(DEFAULT_MEMBER_CAP);
  const [startsAtLocal, setStartsAtLocal] = useState("");
  const [endsAtLocal, setEndsAtLocal] = useState("");
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [houseRules, setHouseRules] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [hasMinimum, setHasMinimum] = useState(false);
  const [minYeses, setMinYeses] = useState(3);
  const [answerWithin, setAnswerWithin] = useState<AnswerWithin>("60");
  const [answerByLocal, setAnswerByLocal] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<Id<"notions"> | null>(null);
  const [walkingRoute, setWalkingRoute] = useState<{ durationSeconds: number } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  // A Business Notion is a public listing, so it sits behind the same ID gate
  // as a Public one (convex/notions.ts enforces this server-side too).
  const canCreatePublic = user?.idVerified === true;
  const canCreateBusiness = canCreatePublic;

  // Searching by name and clicking the map are two ways to answer the same
  // question, so a map pick becomes an ordinary selection. It carries no
  // `placeId`: a dropped pin is not an OSM row, and a place dot's own id
  // isn't in the map's feature properties.
  // Only a new map pick may overwrite the selection, so `location` is read
  // through a ref: panning the map must not undo a place chosen by name.
  const locationRef = useRef(location);
  locationRef.current = location;
  useEffect(() => {
    if (!meetingPlace) return;
    const from = locationRef.current;
    setPlace({
      placeId: null,
      name: meetingPlace.name,
      lat: meetingPlace.lat,
      lng: meetingPlace.lng,
      distanceMeters: from
        ? Math.round(haversineMeters(from.lat, from.lng, meetingPlace.lat, meetingPlace.lng))
        : 0,
    });
  }, [meetingPlace]);

  // The place decides where the Notion actually is. Without one it goes in the
  // middle of the maker's part of town, never where they are standing: everyone
  // the plan reaches sees it. The owner can move it in the room.
  const fallback = location && roughArea(location.lat, location.lng);
  const meetingLat = place?.lat ?? fallback?.lat ?? null;
  const meetingLng = place?.lng ?? fallback?.lng ?? null;
  const mostPeople = capped ? memberCap : MEMBER_CAP_MAX;
  const fewestPeople = Math.min(minYeses, mostPeople);
  const walkMinutes = walkingRoute ? Math.max(1, Math.ceil(walkingRoute.durationSeconds / 60)) : null;

  // A real route is recalculated whenever either endpoint changes. The route
  // is intentionally not approximated while this request is loading.
  useEffect(() => {
    if (!location || !place) {
      setWalkingRoute(null);
      setRouteError(null);
      return;
    }
    let cancelled = false;
    setWalkingRoute(null);
    setRouteError(null);
    void getWalkingRoute({ from: location, to: { lat: place.lat, lng: place.lng } })
      .then((route) => {
        if (!cancelled) setWalkingRoute(route);
      })
      .catch((cause) => {
        if (!cancelled) setRouteError(cause instanceof Error ? cause.message : "Couldn’t calculate a walking route.");
      });
    return () => { cancelled = true; };
  }, [location?.lat, location?.lng, place?.lat, place?.lng, getWalkingRoute]);

  async function handleCreate() {
    if (meetingLat === null || meetingLng === null) {
      setError("Pick a place, or wait for your location on the map.");
      return;
    }
    if (!title.trim()) {
      setError("Give your Notion a title.");
      return;
    }
    if (place && !walkMinutes) {
      setError(routeError ?? "Calculating the walking route…");
      return;
    }
    const startsAt = startsAtLocal ? new Date(startsAtLocal).getTime() : NaN;
    if (startsAtLocal && Number.isNaN(startsAt)) {
      setError("That start time isn’t a real time.");
      return;
    }
    const endsAt = endsAtLocal ? new Date(endsAtLocal).getTime() : NaN;
    if (endsAtLocal && Number.isNaN(endsAt)) {
      setError("That end time isn’t a real time.");
      return;
    }
    if (endsAtLocal && startsAtLocal && endsAt <= startsAt) {
      setError("The end time has to be after the start time.");
      return;
    }
    if (!isValidHouseRules(houseRules)) {
      setError(`House rules can be at most ${HOUSE_RULES_MAX_LENGTH} characters.`);
      return;
    }
    if (joinPassword && !isValidJoinPassword(joinPassword)) {
      setError(`A join password needs at least ${MIN_JOIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (type === "business" && businessName.trim().length < 2) {
      setError("Enter the sponsoring business’s name.");
      return;
    }
    const answerBy =
      answerWithin === "custom"
        ? new Date(answerByLocal).getTime()
        : Date.now() + Number(answerWithin) * 60_000;
    if (hasMinimum && !(answerBy > Date.now())) {
      setError("Pick a time to answer by that hasn’t passed yet.");
      return;
    }
    if (hasMinimum && startsAtLocal && answerBy > startsAt) {
      setError("People need to answer before the plan starts.");
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const roundedWalk =
        Math.ceil((walkMinutes ?? 0) / WALK_ROUNDED_TO_MINUTES) * WALK_ROUNDED_TO_MINUTES;
      // The fields every Notion carries, whichever door it goes through.
      const content = {
        title: title.trim(),
        blurb: blurb.trim(),
        mood,
        placeName: place?.name || "Around here, exact spot to be decided",
        lat: meetingLat,
        lng: meetingLng,
        // With no scheduled time, the route is for leaving immediately.
        leaveInMinutes: startsAtLocal ? leaveInMinutesFor(startsAt, roundedWalk) : 0,
        // The form only enables creation after routing succeeds, so this is a
        // provider-calculated duration rather than a straight-line guess.
        walkMinutes: roundedWalk,
        invitedUserIds: [] as Id<"users">[],
        startsAt: startsAtLocal ? startsAt : undefined,
        endsAt: endsAtLocal ? endsAt : undefined,
        memberCap: capped ? clampMemberCap(memberCap) : undefined,
        requiresApproval: requiresApproval ? true : undefined,
        houseRules: houseRules.trim() || undefined,
        placeId: place?.placeId ?? undefined,
        placeAddress: place?.address,
        joinPassword: joinPassword || undefined,
        minYeses: hasMinimum ? fewestPeople : undefined,
        answerBy: hasMinimum ? answerBy : undefined,
      };

      // A Business Notion goes through the sponsorship action, which authorizes
      // the (stubbed) payment before the room exists. Everything else is a plain
      // create.
      const notionId =
        type === "business"
          ? await createSponsored({ ...content, businessName: businessName.trim() })
          : await createNotion({ ...content, type, origin: "user" });
      if (onCreated) await onCreated(notionId, title.trim());
      else setCreatedId(notionId);
    } catch (cause) {
      setError(errorText(cause, "Couldn’t create the Notion."));
    } finally {
      setCreating(false);
    }
  }

  // Step two: the Notion exists, and the flow is now about getting people in.
  if (createdId) {
    return (
      <div className={embedded ? "" : "w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl"}>
        <p className="font-semibold">“{title.trim()}” is live</p>
        <p className="mt-1 text-sm text-neutral-500">
          Share it now, or open the room and use the group tools.
        </p>
        <div className="mt-3 space-y-3">
          <InviteFriends notionId={createdId} />
          <InviteShare notionId={createdId} />
        </div>
        <button
          onClick={() => router.push(`/notion/${createdId}`)}
          className="mt-3 w-full rounded-xl bg-violet-600 py-2 font-semibold text-white"
        >
          Open the room
        </button>
      </div>
    );
  }

  return (
    <div
      className={
        embedded
          ? ""
          : "max-h-[70vh] w-80 overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl"
      }
    >
      {!embedded && (
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-semibold">Create a Notion</p>
          <span className="text-xs font-medium text-violet-700">RALLY flow</span>
        </div>
      )}
      <p className="mt-1 text-sm text-neutral-500">
        Set the activity, place, and visibility. You can organize the details in the room.
      </p>

      <div className="mt-3 space-y-3">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="What are you planning?"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <textarea
          value={blurb}
          onChange={(event) => setBlurb(event.target.value)}
          placeholder="Add details for people who join"
          rows={3}
          className="w-full resize-none rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />

        <PlacePicker
          location={location}
          value={place}
          onChange={setPlace}
          picking={pickingMeetingPlace}
          onTogglePicker={onToggleMeetingPlacePicker}
        />

        <div>
          <p className="text-sm font-medium">What&apos;s the vibe?</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {MOODS.map((item) => (
              <button
                key={item.id}
                onClick={() => setMood(item.id)}
                className={`rounded-full border px-2 py-1 text-xs ${
                  mood === item.id ? "border-blue-600 bg-blue-50" : "border-neutral-300"
                }`}
              >
                {item.emoji} {item.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="starts-at" className="text-sm font-medium">
            When? <span className="font-normal text-neutral-500">(optional)</span>
          </label>
          <input
            id="starts-at"
            type="datetime-local"
            value={startsAtLocal}
            onChange={(event) => setStartsAtLocal(event.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-neutral-500">
            {!startsAtLocal
              ? "No time set — Rally assumes you leave now."
              : place
                ? routeError
                  ? routeError
                  : walkMinutes
                    ? `${walkMinutes}-minute walking route from you.`
                    : "Calculating the walking route…"
                : "Add a place above and Rally calculates the walking route."}
          </p>
        </div>

        <div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={hasMinimum}
              onChange={(event) => setHasMinimum(event.target.checked)}
              className="accent-blue-600"
            />
            Only if enough people say yes
          </label>
          {hasMinimum && (
            <div className="mt-1 space-y-2 rounded-xl bg-blue-50 p-3">
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={MIN_YESES_MIN}
                  max={Math.min(mostPeople, 20)}
                  value={fewestPeople}
                  onChange={(event) => setMinYeses(Number(event.target.value))}
                  className="min-w-0 flex-1 accent-blue-600"
                  aria-label="Fewest people"
                />
                <span className="shrink-0 text-right text-sm font-semibold text-blue-700">
                  {fewestPeople} people
                </span>
              </div>
              <label className="flex flex-wrap items-center gap-2 text-sm">
                They answer
                <select
                  value={answerWithin}
                  onChange={(event) => setAnswerWithin(event.target.value as AnswerWithin)}
                  className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-2 py-1.5"
                >
                  {ANSWER_WITHIN.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {answerWithin === "custom" && (
                <input
                  type="datetime-local"
                  value={answerByLocal}
                  onChange={(event) => setAnswerByLocal(event.target.value)}
                  aria-label="Answer by"
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
                />
              )}
              <p className="text-xs text-neutral-600">
                That includes you. With fewer by then, the plan is called off, nobody is a no-show,
                and everyone’s hand goes back up.
              </p>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="ends-at" className="text-sm font-medium">
            Ends <span className="font-normal text-neutral-500">(optional)</span>
          </label>
          <input
            id="ends-at"
            type="datetime-local"
            value={endsAtLocal}
            onChange={(event) => setEndsAtLocal(event.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-neutral-500">
            After this time, nobody new can join. Leave it empty for no end.
          </p>
        </div>

        <div>
          <p className="text-sm font-medium">Visibility</p>
          <div className="mt-1 flex gap-2">
            <button
              onClick={() => setType("private")}
              className={`flex-1 rounded-lg border px-2 py-2 text-sm font-medium ${
                type === "private" ? "border-blue-600 bg-blue-50" : "border-neutral-300"
              }`}
            >
              Private
            </button>
            <button
              onClick={() => canCreatePublic && setType("public")}
              disabled={!canCreatePublic}
              className={`flex-1 rounded-lg border px-2 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                type === "public" ? "border-blue-600 bg-blue-50" : "border-neutral-300"
              }`}
            >
              Public
            </button>
            <button
              onClick={() => canCreateBusiness && setType("business")}
              disabled={!canCreateBusiness}
              className={`flex-1 rounded-lg border px-2 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                type === "business" ? "border-orange-600 bg-orange-50" : "border-neutral-300"
              }`}
            >
              Business
            </button>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            {type === "business"
              ? canCreateBusiness
                ? "Sponsored: shows on the map with an orange pin and a “Sponsored” badge."
                : "Business Notions require ID verification."
              : type === "public"
                ? canCreatePublic
                  ? "Anyone nearby can find this on the map and join."
                  : "Public Notions require ID verification."
                : "Invite-only: people join with your link, or with the name and password."}
          </p>
        </div>

        {type === "business" && (
          <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-3">
            <label htmlFor="business-name" className="text-sm font-medium">
              Sponsoring business
            </label>
            <input
              id="business-name"
              value={businessName}
              onChange={(event) => setBusinessName(event.target.value)}
              placeholder="e.g. Blue Bottle Coffee"
              className="mt-1 w-full rounded-lg border border-orange-300 px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-neutral-600">
              {sponsorship
                ? `${formatPrice(sponsorship.priceCents)} to list.${
                    sponsorship.usingStubProvider ? " Payment is stubbed — no real charge is made." : ""
                  }`
                : "Loading sponsorship price…"}
            </p>
          </div>
        )}

        <div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={capped}
              onChange={(event) => setCapped(event.target.checked)}
              className="accent-blue-600"
            />
            Cap the group
          </label>
          {capped && (
            <div className="mt-1 flex items-center gap-2">
              <input
                type="range"
                min={MEMBER_CAP_MIN}
                max={MEMBER_CAP_MAX}
                value={memberCap}
                onChange={(event) => setMemberCap(Number(event.target.value))}
                className="min-w-0 flex-1 accent-blue-600"
                aria-label="Member cap"
              />
              <span className="w-16 shrink-0 text-right text-sm font-semibold text-blue-700">
                {memberCap} max
              </span>
            </div>
          )}
        </div>

        {type !== "private" && (
          <div>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(event) => setRequiresApproval(event.target.checked)}
                className="accent-blue-600"
              />
              Approve people before they join
            </label>
            <p className="mt-1 text-xs text-neutral-500">
              People who find this on the map ask first; you let them in. Your invite link and
              password still let people straight through.
            </p>
          </div>
        )}

        <div>
          <label htmlFor="house-rules" className="text-sm font-medium">
            House rules <span className="font-normal text-neutral-500">(optional)</span>
          </label>
          <textarea
            id="house-rules"
            value={houseRules}
            onChange={(event) => setHouseRules(event.target.value)}
            placeholder="One thing everyone who joins should know"
            rows={2}
            maxLength={HOUSE_RULES_MAX_LENGTH}
            className="mt-1 w-full resize-none rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label htmlFor="join-password" className="text-sm font-medium">
            Join password <span className="font-normal text-neutral-500">(optional)</span>
          </label>
          <input
            id="join-password"
            type="text"
            value={joinPassword}
            onChange={(event) => setJoinPassword(event.target.value)}
            placeholder="Say it out loud, not a secret account password"
            autoComplete="off"
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-neutral-500">
            With one set, people can join by typing this Notion&apos;s name and password — no
            friend request needed.
          </p>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <button
          onClick={handleCreate}
          disabled={creating || (meetingLat === null && !place) || (Boolean(place) && !walkMinutes)}
          className="w-full rounded-xl bg-violet-600 py-2 font-semibold text-white disabled:opacity-50"
        >
          {creating
            ? "Creating…"
            : meetingLat !== null
              ? submitLabel
              : "Waiting for your location…"}
        </button>
      </div>
    </div>
  );
}
