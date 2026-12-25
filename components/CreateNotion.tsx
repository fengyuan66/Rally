"use client";

import { useEffect, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { moodById, MOODS, MoodId } from "@/lib/moods";
import { useCurrentUser } from "@/lib/currentUser";
import { PickedPlace, PlacePicker } from "@/components/PlacePicker";
import { HelperChat } from "@/components/HelperChat";
import { HelperPanel } from "@/components/HelperPanel";
import { InviteFriends } from "@/components/InviteFriends";
import { InviteShare } from "@/components/InviteShare";
import {
  DEFAULT_MEMBER_CAP,
  HOUSE_RULES_MAX_LENGTH,
  MEMBER_CAP_MAX,
  MEMBER_CAP_MIN,
  MIN_JOIN_PASSWORD_LENGTH,
  MIN_YESES_MIN,
  PLACE_TO_BE_DECIDED,
  clampMemberCap,
  isValidHouseRules,
  isValidJoinPassword,
  leaveInMinutesFor,
} from "@/lib/notionJoin";
import { haversineMeters, roughArea } from "@/convex/geo";
import { errorText } from "@/lib/errorText";
import type { FormChanges } from "@/convex/helper";
import type { HelperMessage } from "@/components/HelperChat";
import type { MeetingPlacePick } from "@/components/RallyMap";

type NotionVisibility = "private" | "public" | "business";
type DraftStop = NonNullable<FunctionArgs<typeof api.notions.create>["stops"]>[number];
type CopyDraft = Extract<FunctionReturnType<typeof api.copyNotion.draft>, { refusal: null }>;

/** What a date and time field holds, on this browser's clock. */
function toLocalField(at: number | null | undefined): string {
  if (!at) return "";
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The other way around. Null for an empty or impossible time. */
function fromLocalField(value: string): number | null {
  return new Date(value).getTime() || null;
}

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
  /** Makes this a copy of the plan in an invite, starting out filled in. */
  copyOf?: CopyDraft & { inviteId: Id<"notionInvites"> };
  /** Called once the Notion exists, in place of the share step. */
  onCreated?: (notionId: Id<"notions">, title: string) => void | Promise<void>;
}

type FormPlace = Omit<PickedPlace, "distanceMeters">;

/** How far away it is, for the place picker. Your location may only be known later on. */
function withDistance(place: FormPlace, from: { lat: number; lng: number } | null): PickedPlace {
  const meters = from ? haversineMeters(from.lat, from.lng, place.lat, place.lng) : 0;
  return { ...place, distanceMeters: Math.round(meters) };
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
  copyOf,
  onCreated,
}: CreateNotionProps) {
  const router = useRouter();
  // The creator is the signed-in user: `notions.create` takes it from ctx.auth,
  // and this read is only to disable the Public option before the round trip.
  const { user } = useCurrentUser();
  const createNotion = useMutation(api.notions.create);
  const launchCopy = useMutation(api.copyNotion.launch);
  const askHelper = useAction(api.helper.draft);
  const createSponsored = useAction(api.sponsorship.createSponsored);
  const sponsorship = useQuery(api.sponsorship.pricing, {});
  const getWalkingRoute = useAction(api.walking.route);

  const [title, setTitle] = useState(copyOf?.title ?? "");
  const [blurb, setBlurb] = useState(copyOf?.blurb ?? "");
  const [mood, setMood] = useState<MoodId>(moodById(copyOf?.mood ?? "")?.id ?? startMood);
  const [place, setPlace] = useState<FormPlace | null>(copyOf?.place ?? null);
  const [stops, setStops] = useState<DraftStop[]>(copyOf?.stops ?? []);
  const [bringMap, setBringMap] = useState(true);
  // One talk with the helper per form: a new form starts a new one.
  const [formKey] = useState(() => Math.random().toString(36));
  const [type, setType] = useState<NotionVisibility>("private");
  const [businessName, setBusinessName] = useState("");
  const [capped, setCapped] = useState(true);
  const [memberCap, setMemberCap] = useState(DEFAULT_MEMBER_CAP);
  // A time that has passed is no use to a copy, so it starts without one.
  const [originalIsPast] = useState(() => (copyOf?.startsAt ?? Infinity) <= Date.now());
  const [startsAtLocal, setStartsAtLocal] = useState(
    originalIsPast ? "" : toLocalField(copyOf?.startsAt),
  );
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
  // Only a new map pick may overwrite the selection: panning the map must not
  // undo a place chosen by name.
  useEffect(() => {
    if (!meetingPlace) return;
    const { name, lat, lng } = meetingPlace;
    setPlace({ placeId: null, name, lat, lng });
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

  // The walking time is a nicety on a copy: the place came with it, perhaps in
  // someone's inbox where there is no map and no location.
  const waitingForWalk =
    Boolean(place) && !walkMinutes && (!copyOf || (location !== null && routeError === null));

  /** Takes what the helper filled in. The person still creates the plan themselves. */
  function applyChanges(changes: FormChanges) {
    if (changes.title !== undefined) setTitle(changes.title);
    if (changes.blurb !== undefined) setBlurb(changes.blurb);
    const newMood = moodById(changes.mood ?? "");
    if (newMood) setMood(newMood.id);
    if (changes.place) setPlace(changes.place);
    if (changes.startsAt !== undefined) setStartsAtLocal(toLocalField(changes.startsAt));
    if (changes.endsAt !== undefined) setEndsAtLocal(toLocalField(changes.endsAt));
    if (changes.memberCap !== undefined) setCapped(changes.memberCap !== null);
    if (changes.memberCap) setMemberCap(changes.memberCap);
    if (changes.houseRules !== undefined) setHouseRules(changes.houseRules ?? "");
    if (changes.minimum !== undefined) setHasMinimum(changes.minimum !== null);
    if (changes.minimum) {
      setMinYeses(changes.minimum.minYeses);
      setAnswerWithin("custom");
      setAnswerByLocal(toLocalField(changes.minimum.answerBy));
    }
    if (changes.stops) setStops(changes.stops);
  }

  async function handleAskHelper(messages: HelperMessage[]) {
    const { changes, ...turn } = await askHelper({
      form: {
        title,
        blurb,
        mood,
        placeName: place?.name ?? null,
        startsAt: fromLocalField(startsAtLocal),
        endsAt: fromLocalField(endsAtLocal),
        memberCap: capped ? memberCap : null,
        houseRules,
        stops,
      },
      messages,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      // Only the area: that is all it takes to find places nearby.
      location: location && roughArea(location.lat, location.lng),
    });
    applyChanges(changes);
    return turn;
  }

  async function handleCreate() {
    if (meetingLat === null || meetingLng === null) {
      setError("Pick a place, or wait for your location on the map.");
      return;
    }
    if (!title.trim()) {
      setError("Give your Notion a title.");
      return;
    }
    if (waitingForWalk) {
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
        placeName: place?.name || PLACE_TO_BE_DECIDED,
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
        stops: stops.length > 0 ? stops : undefined,
      };

      // A Business Notion goes through the sponsorship action, which authorizes
      // the (stubbed) payment before the room exists. Everything else is a plain
      // create.
      const notionId =
        type === "business"
          ? await createSponsored({ ...content, businessName: businessName.trim() })
          : copyOf
            ? await launchCopy({ ...content, type, inviteId: copyOf.inviteId, bringMap })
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
      <div className={embedded ? "" : "max-h-[70vh] w-80 overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl"}>
        <p className="font-semibold">“{title.trim()}” is live</p>
        <p className="mt-1 text-sm text-neutral-500">
          Share it now, or open the room and use the group tools.
        </p>
        <div className="mt-3 space-y-3">
          <InviteFriends notionId={createdId} />
          {user && <HelperPanel notionId={createdId} userId={user._id} isOwner closed={false} />}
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
      {copyOf ? (
        <div className="space-y-1 text-sm text-neutral-600">
          <p>
            Change anything you like. This is a new plan of your own: nobody from the original is in
            it, and launching it turns that invite down.
          </p>
          {copyOf.detailsStay && (
            <p>
              The original isn’t open to everyone, so any stops and map drawings stay with the
              people in it.
            </p>
          )}
          {originalIsPast && <p>Its start time has passed, so pick a new one.</p>}
        </div>
      ) : (
        <p className="mt-1 text-sm text-neutral-500">
          Set the activity, place, and visibility. You can organize the details in the room.
        </p>
      )}

      {user && (
        <details className="mt-3 rounded-xl border border-violet-200 bg-violet-50/40 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-violet-800">
            🤖 Plan it with the helper
          </summary>
          <div className="mt-2">
            <HelperChat
              talkKey={`${user._id}/new/${formKey}`}
              intro="Say what you have in mind and it fills in the form. Nothing is made until you do that yourself."
              ideas={
                copyOf
                  ? ["Make it later in the evening", "Find a different place nearby"]
                  : ["Dinner and a walk tomorrow evening", "Something active this weekend"]
              }
              onAsk={handleAskHelper}
            />
            <p className="mt-2 text-xs text-neutral-500">
              An outside AI service reads this talk and the form, but not the password.
            </p>
          </div>
        </details>
      )}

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
          value={place && withDistance(place, location)}
          onChange={setPlace}
          picking={pickingMeetingPlace}
          onTogglePicker={onToggleMeetingPlacePicker}
        />

        {stops.length > 0 && (
          <div>
            <p className="text-sm font-medium">Stops</p>
            <ol className="mt-1 space-y-1">
              {stops.map((stop, index) => (
                <li
                  key={index}
                  className="flex items-center gap-2 rounded-lg bg-neutral-100 px-3 py-1.5 text-sm"
                >
                  <span className="min-w-0 flex-1 break-words">
                    {stop.label}
                    <span className="block text-xs text-neutral-500">
                      {stop.timeLabel}
                      {stop.placeName ? ` · ${stop.placeName}` : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setStops(stops.filter((other) => other !== stop))}
                    aria-label={`Remove the stop ${stop.label}`}
                    className="h-8 w-8 shrink-0 rounded-full text-red-600 hover:bg-neutral-200"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}

        {copyOf && copyOf.mapItems > 0 && (
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={bringMap}
              onChange={(event) => setBringMap(event.target.checked)}
              className="accent-blue-600"
            />
            Bring its map along (pins and routes)
          </label>
        )}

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
                    : location
                      ? "Calculating the walking route…"
                      : "Rally can work out the walk once it knows where you are."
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
            {/* A sponsored listing is bought, not copied. */}
            {!copyOf && (
              <button
                onClick={() => canCreateBusiness && setType("business")}
                disabled={!canCreateBusiness}
                className={`flex-1 rounded-lg border px-2 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                  type === "business" ? "border-orange-600 bg-orange-50" : "border-neutral-300"
                }`}
              >
                Business
              </button>
            )}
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
          disabled={creating || (meetingLat === null && !place) || waitingForWalk}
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
