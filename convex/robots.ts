import { v } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import {
  ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  MutationCtx,
  QueryCtx,
} from "./_generated/server";
import { api, internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { Circle, handOf, isHandUp, loadCircle, mayMatch, maySeeHand } from "./access";
import { askAi, hasAi, robotCallsAllowed } from "./ai";
import { AREA_REACH_METERS, haversineMeters, latBand, roughArea } from "./geo";
import { partyMemberIds } from "./hands";
import { sendInvite } from "./invites";
import { insertNotion } from "./notions";
import { isAdultsOnly, mayRobotUse, openFor, outingKind, robotPlaceKind } from "./robotPlaces";
import { Brief, fitToShow, Idea, readIdeas, wordsForAi, writeBrief } from "./robotWords";
import { isUnder18 } from "../lib/age";
import { moodById } from "../lib/moods";
import { leaveInMinutesFor, MIN_YESES_MIN } from "../lib/notionJoin";
import { localTime } from "../lib/openingHours";
import { placeRegionAt } from "../lib/placeRegions";
import { categoryById } from "../lib/places";
import { handExpiresAt } from "../lib/when";

// Lobby robots: they look at the raised hands in one part of a city, draft plans
// and invite people. The AI proposes and this file decides.
//
//   wake      every minute: which areas are due a look?
//   roam      one look at one area:
//     begin     gathers the hands, if there is anything new about them
//     makePlan  checks one of the AI's ideas and makes it real, or refuses it
//     (then the same again for whoever was left out)
//     bringIn   offers anyone still left a place in a plan already made
//
// A robot is not a person: it never gets a `members` row. Its plan has no owner
// until somebody it invited says yes (`awaitingOwner`, convex/membership.ts).
// Every group goes through `mayMatch` and every invite through `sendInvite`.

type Ctx = QueryCtx | MutationCtx;
type Hand = Doc<"statuses">;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// --- What it may cost. Each look asks the AI at most twice. ---
/** The same area is left alone this long, however many hands go up and down. */
const LOOK_EVERY_MS = 3 * MINUTE;
/** After the AI fails, the area waits longer. */
const REST_AFTER_FAILURE_MS = 15 * MINUTE;
/** Room for an answer with ten plans in it. Calls an hour and a day: `robotCallsAllowed`. */
const ANSWER_ROOM = 1_800;
/** Nobody is watching a robot think, so it can wait out a limit that is counted by the minute. */
const PATIENCE_MS = 65_000;

// --- How much is looked at. ---
const AREA_LAT_DEG = 0.1; // About 11 km each way.
const AREA_LNG_DEG = 0.15;
const HANDS_READ = 1_000;
const AREAS_PER_WAKE = 10;
/** Hands farther than this from the first one are left for another look. */
const GATHER_METERS = 10_000;
const HANDS_CHECKED = 60;
const MAX_UNITS = 30;
const MAX_PEOPLE_GATHERED = 60;
const SEEN_KEPT = 400;

// --- What makes a plan. ---
const PLAN_REACH_METERS = 8_000;
const MAX_GROUP = 12;
/** Time to answer and get there. */
const SOONEST_START_MS = 30 * MINUTE;
const LATEST_START_MS = 8 * DAY;
// Enough to choose from. More costs more, and makes the AI's choice worse, not better.
const PLACES_PER_MOOD = 9;
const SAME_KIND_PER_MOOD = 3;
const OTHER_KINDS = 12;
const TIMES_OFFERED = 18;
const DEFAULT_TIME_ZONE = "America/Vancouver";

/** A place is not suggested again to someone who passed on it this recently. */
const SAME_PLACE_MS = 7 * DAY;
/** After a "no thanks", nor is the same kind of outing. */
const SAME_KIND_MS = DAY;

const TITLE_MAX = 60;
const SENTENCE_MAX = 240;

const zoneAt = (lat: number, lng: number) => placeRegionAt(lat, lng)?.timeZone ?? DEFAULT_TIME_ZONE;
const areaOf = (lat: number, lng: number) =>
  `${Math.floor(lat / AREA_LAT_DEG)}:${Math.floor(lng / AREA_LNG_DEG)}`;

// ---------------------------------------------------------------------------
// When to look
// ---------------------------------------------------------------------------

/**
 * Runs every minute (convex/crons.ts) and sends a robot to each area that has a
 * hand up and has been left alone long enough. Nothing people tap starts a robot,
 * so tapping quickly cannot either.
 */
export const wake = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!hasAi()) return;
    const now = Date.now();
    const active = await ctx.db
      .query("statuses")
      .withIndex("by_active_and_lat", (q) => q.eq("active", true))
      .take(HANDS_READ);
    const up = active.filter((hand) => isHandUp(hand, now));
    if (up.length < 2) return;

    // Demo hands are always up, so they are no reason to go and look.
    const areas = new Set(up.filter((hand) => !hand.isDemo).map((hand) => areaOf(hand.lat, hand.lng)));
    let sent = 0;
    for (const area of areas) {
      if (sent >= AREAS_PER_WAKE) break;
      const row = await areaRow(ctx, area);
      if (row && row.nextLookAt > now) continue;
      const nextLookAt = now + LOOK_EVERY_MS;
      if (row) await ctx.db.patch(row._id, { nextLookAt });
      else await ctx.db.insert("robotAreas", { area, nextLookAt, seen: [] });
      await ctx.scheduler.runAfter(0, internal.robots.roam, { area });
      sent++;
    }
  },
});

async function areaRow(ctx: Ctx, area: string) {
  return await ctx.db
    .query("robotAreas")
    .withIndex("by_area", (q) => q.eq("area", area))
    .unique();
}

/** Books one call to the AI, or says no when the hour's or the day's are used up. */
export const bookCall = internalMutation({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    const lastDay = await ctx.db
      .query("robotCalls")
      .withIndex("by_hour", (q) => q.gt("hour", hour - DAY))
      .take(24);
    const thisHour = lastDay.find((row) => row.hour === hour);
    const today = lastDay.reduce((sum, row) => sum + row.calls, 0);
    const { perHour, perDay } = robotCallsAllowed();
    if ((thisHour?.calls ?? 0) >= perHour || today >= perDay) return false;
    if (thisHour) await ctx.db.patch(thisHour._id, { calls: thisHour.calls + 1 });
    else await ctx.db.insert("robotCalls", { hour, calls: 1 });
    return true;
  },
});

/** The AI was no help: leave the area a while, then look at the same hands afresh. */
export const rest = internalMutation({
  args: { area: v.string() },
  handler: async (ctx, { area }) => {
    const row = await areaRow(ctx, area);
    if (row) await ctx.db.patch(row._id, { seen: [], nextLookAt: Date.now() + REST_AFTER_FAILURE_MS });
  },
});

// ---------------------------------------------------------------------------
// The hands
// ---------------------------------------------------------------------------

/** One person, or a whole party. A robot takes all of it or none of it. */
type Unit = { hand: Hand; people: { user: Doc<"users">; hand: Hand }[] };

/**
 * Everyone who goes with this hand, or null if a robot should leave them be: not
 * all of the party has a hand up, or one of them has yet to answer a robot.
 */
async function wholeUnit(ctx: Ctx, hand: Hand, now: number): Promise<Unit | null> {
  const party = hand.partyId ? await partyMemberIds(ctx, hand.partyId) : [];
  const ids = party.includes(hand.userId) ? party : [hand.userId];
  const people: Unit["people"] = [];
  for (const id of ids) {
    const user = await ctx.db.get(id);
    const theirs = id === hand.userId ? hand : await handOf(ctx, id);
    if (!user || user.isRobot || !isHandUp(theirs, now)) return null;
    if (ids.length > 1 && theirs.partyId !== hand.partyId) return null;
    if (await hasRobotInvite(ctx, id)) return null;
    people.push({ user, hand: theirs });
  }
  return { hand, people };
}

async function hasRobotInvite(ctx: Ctx, userId: Id<"users">): Promise<boolean> {
  const pending = await ctx.db
    .query("notionInvites")
    .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", userId).eq("state", "pending"))
    .order("desc")
    .take(50);
  return pending.some((invite) => invite.sentBy === "robot");
}

/**
 * Changes whenever there is something new to think about: a hand raised or
 * changed, or an invite answered or taken back.
 */
async function newsKey(ctx: Ctx, unit: Unit): Promise<string> {
  const parts: string[] = [seenPrefix(unit.hand)];
  for (const { user } of unit.people) {
    for (const state of ["accepted", "declined", "withdrawn"] as const) {
      const last = await ctx.db
        .query("notionInvites")
        .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", user._id).eq("state", state))
        .order("desc")
        .first();
      if (last) parts.push(last._id);
    }
  }
  // Short, because hundreds are kept in one row.
  let hash = 5381;
  for (const char of parts.join()) hash = (Math.imul(hash, 33) ^ char.charCodeAt(0)) >>> 0;
  return `${parts[0]}${hash.toString(36)}`;
}
const seenPrefix = (hand: Hand) => `${hand._id}:${hand.lastSeenAt}:`;

/** The stretch of time a hand is up for. "Tonight" starts at five, "weekend" on Saturday. */
function freeTime(hand: Hand, now: number): { from: number; until: number } {
  // A demo hand never runs out, but it still says "tonight" or "weekend".
  const until = hand.expiresAt ?? handExpiresAt(hand.when ?? "now", zoneAt(hand.lat, hand.lng), now);
  // They run out at four in the morning and at midnight on Sunday (lib/when.ts).
  const starts = { now, tonight: until - 11 * HOUR, weekend: until - 2 * DAY }[hand.when ?? "now"];
  return { from: Math.max(now, starts), until };
}

function isFreeAt(hand: Hand, at: number, now: number): boolean {
  const { from, until } = freeTime(hand, now);
  return at >= from && at < until;
}

/** Whether a place is as near as this hand asked for, going by its rough area. */
function inReach(hand: Hand, place: { lat: number; lng: number }): boolean {
  const area = roughArea(hand.lat, hand.lng);
  const limit = Math.min(hand.radiusMeters, PLAN_REACH_METERS) + AREA_REACH_METERS;
  return haversineMeters(area.lat, area.lng, place.lat, place.lng) <= limit;
}

/** A hint for the AI, so that it does not waste ideas. `mayMatch` decides. */
function couldGoTogether(a: Unit, b: Unit, circles: Map<Id<"users">, Circle>): boolean {
  return a.people.every((one) =>
    b.people.every((other) => {
      const [mine, theirs] = [circles.get(one.user._id)!, circles.get(other.user._id)!];
      return maySeeHand(mine, other.hand, other.user) && maySeeHand(theirs, one.hand, one.user);
    }),
  );
}

/**
 * The hands a robot finds in one area, or null if there is nothing new to do.
 * `leadId` stands for a whole party. Only for `roam`: `area` is the middle of
 * someone's rough area, and none of the ids are for the AI.
 */
export const begin = internalMutation({
  args: { area: v.string() },
  handler: async (ctx, { area }) => {
    const now = Date.now();
    const row = await areaRow(ctx, area);
    const seen = new Set(row?.seen);
    const seenBefore = new Set(row?.seen.map((key) => key.slice(0, key.lastIndexOf(":") + 1)));

    const middle = (Number(area.split(":")[0]) + 0.5) * AREA_LAT_DEG;
    const band = latBand(middle, GATHER_METERS + (AREA_LAT_DEG / 2) * 111_000);
    const active = await ctx.db
      .query("statuses")
      .withIndex("by_active_and_lat", (q) =>
        q.eq("active", true).gte("lat", band.min).lte("lat", band.max),
      )
      .take(HANDS_READ);
    const up = active.filter((hand) => isHandUp(hand, now));

    // Start from whoever has waited longest without a robot having seen them.
    const isNew = (hand: Hand) => !seenBefore.has(seenPrefix(hand));
    const starts = up
      .filter((hand) => !hand.isDemo && areaOf(hand.lat, hand.lng) === area)
      .sort((a, b) => Number(isNew(b)) - Number(isNew(a)) || a.lastSeenAt - b.lastSeenAt);
    let first: Unit | null = null;
    for (const hand of starts.slice(0, HANDS_CHECKED)) {
      const unit = await wholeUnit(ctx, hand, now);
      if (unit && !seen.has(await newsKey(ctx, unit))) {
        first = unit;
        break;
      }
    }
    if (!first) return null;

    const center = roughArea(first.hand.lat, first.hand.lng);
    const nearest = up
      .map((hand) => ({ hand, meters: haversineMeters(center.lat, center.lng, hand.lat, hand.lng) }))
      .filter(({ meters }) => meters <= GATHER_METERS)
      .sort((a, b) => a.meters - b.meters)
      .slice(0, 2 * HANDS_CHECKED);
    const units: Unit[] = [first];
    const taken = new Set(first.people.map(({ user }) => user._id));
    for (const { hand } of nearest) {
      if (units.length >= MAX_UNITS || taken.size >= MAX_PEOPLE_GATHERED) break;
      if (taken.has(hand.userId)) continue;
      const unit = await wholeUnit(ctx, hand, now);
      if (!unit) continue;
      units.push(unit);
      for (const { user } of unit.people) taken.add(user._id);
    }

    const keys: string[] = [];
    for (const unit of units) keys.push(await newsKey(ctx, unit));
    if (row) {
      const older = row.seen.filter((key) => !keys.includes(key));
      await ctx.db.patch(row._id, { seen: [...older, ...keys].slice(-SEEN_KEPT) });
    }

    const circles = new Map<Id<"users">, Circle>();
    for (const userId of taken) circles.set(userId, await loadCircle(ctx, userId));
    const names = [...circles.values()].map(({ user }) => user.name ?? "");
    return {
      center,
      hands: units.map((unit) => ({
        leadId: unit.hand.userId,
        userIds: unit.people.map(({ user }) => user._id),
        isDemo: unit.people.every(({ hand }) => hand.isDemo === true),
        mood: unit.hand.mood,
        words: wordsForAi(unit.hand.freeText, names),
        ...freeTime(unit.hand, now),
        area: roughArea(unit.hand.lat, unit.hand.lng),
        reachMeters: Math.min(unit.hand.radiusMeters, PLAN_REACH_METERS) + AREA_REACH_METERS,
        goesWith: units
          .filter((other) => other !== unit && couldGoTogether(unit, other, circles))
          .map((other) => other.hand.userId),
      })),
    };
  },
});
type Look = NonNullable<FunctionReturnType<typeof internal.robots.begin>>;
type LookHand = Look["hands"][number];

/** The hands that could be in some plan at all: with others, or as a party. */
function worthAsking(hands: LookHand[]): LookHand[] {
  const ids = new Set(hands.map((hand) => hand.leadId));
  const possible = hands.filter(
    (hand) => hand.userIds.length > 1 || hand.goesWith.some((id) => ids.has(id)),
  );
  return possible.some((hand) => !hand.isDemo) ? possible : [];
}

// ---------------------------------------------------------------------------
// Places and times to choose from
// ---------------------------------------------------------------------------

/** Which of these a robot may send people to. Asked again for each plan it makes. */
export const allowedPlaces = internalQuery({
  args: { placeIds: v.array(v.id("places")) },
  returns: v.array(v.id("places")),
  handler: async (ctx, { placeIds }) => {
    const allowed: Id<"places">[] = [];
    for (const id of placeIds) if (await mayRobotUse(ctx, await ctx.db.get(id))) allowed.push(id);
    return allowed;
  },
});

/** Start times worth offering: the next hour or two closely, later ones on the hour. */
function startTimes(hands: LookHand[], now: number, timeZone: string): number[] {
  const wanted = (at: number) => hands.some((hand) => at >= hand.from && at < hand.until);
  const quarter = 15 * MINUTE;
  const soonest = Math.ceil((now + SOONEST_START_MS) / quarter) * quarter;
  const times = [0, 1, 2].map((step) => soonest + step * 2 * quarter).filter(wanted);
  const last = Math.min(Math.max(...hands.map((hand) => hand.until)), now + LATEST_START_MS);
  for (let at = Math.ceil((soonest + HOUR) / HOUR) * HOUR; at < last; at += HOUR) {
    const hour = Math.floor(localTime(new Date(at), timeZone).minutes / 60);
    // Far ahead, every other hour is choice enough.
    if (hour < 10 || hour > 22 || (at > now + 12 * HOUR && hour % 2 === 1)) continue;
    if (wanted(at)) times.push(at);
  }
  return [...new Set(times)].slice(0, TIMES_OFFERED);
}

const clock = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);

type FoundPlace = FunctionReturnType<typeof api.places.nearby>[number];

/** Real places around the first hand: the best few for each mood, and other kinds. */
async function findPlaces(ctx: ActionCtx, look: Look, times: number[], timeZone: string) {
  const around = { ...look.center, radiusMeters: PLAN_REACH_METERS };
  const usable = (place: FoundPlace) =>
    robotPlaceKind(place) !== null &&
    look.hands.some((hand) => isNear(hand, place)) &&
    times.some((at) => openFor(place, at, 60, timeZone) !== "closed");

  const chosen = new Map<Id<"places">, FoundPlace>();
  for (const mood of new Set(look.hands.map((hand) => hand.mood))) {
    if (mood === "surprise") continue;
    const found: FoundPlace[] = await ctx.runQuery(api.places.nearby, { ...around, mood, limit: 80 });
    // Downtown, the nearest are whatever shares the block, so take the best known.
    const best = found.filter(usable).sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
    const ofKind = new Map<string, number>();
    const mixed = best.filter((place) => {
      const kind = outingKind(place);
      ofKind.set(kind, (ofKind.get(kind) ?? 0) + 1);
      return ofKind.get(kind)! <= SAME_KIND_PER_MOOD;
    });
    for (const place of mixed.slice(0, PLACES_PER_MOOD)) chosen.set(place._id, place);
  }
  // What someone typed may call for a kind of place their mood does not cover.
  const anywhere: FoundPlace[] = await ctx.runQuery(api.places.nearby, { ...around, limit: 400 });
  const kinds = new Set([...chosen.values()].map(outingKind));
  let others = 0;
  for (const place of anywhere) {
    if (others >= OTHER_KINDS) break;
    if (kinds.has(outingKind(place)) || !usable(place)) continue;
    kinds.add(outingKind(place));
    chosen.set(place._id, place);
    others++;
  }

  const allowed: Id<"places">[] = await ctx.runQuery(internal.robots.allowedPlaces, {
    placeIds: [...chosen.keys()],
  });
  return allowed.map((id) => chosen.get(id)!);
}

const isNear = (hand: LookHand, place: { lat: number; lng: number }) =>
  haversineMeters(hand.area.lat, hand.area.lng, place.lat, place.lng) <= hand.reachMeters;

/** `indexesWhere([a, b, c], test)`: where in the list the ones that pass are. */
const indexesWhere = <Row>(rows: Row[], test: (row: Row) => boolean) =>
  rows.flatMap((row, i) => (test(row) ? [i] : []));

function briefFor(hands: LookHand[], places: FoundPlace[], times: number[], look: Look): Brief {
  const { lat, lng } = look.center;
  const timeZone = zoneAt(lat, lng);
  return {
    city: placeRegionAt(lat, lng)?.label ?? "a city",
    now: clock(Date.now(), timeZone),
    times: times.map((at) => ({ at, label: clock(at, timeZone) })),
    hands: hands.map((hand) => ({
      leadId: hand.leadId,
      people: hand.userIds.length,
      mood: hand.mood,
      words: hand.words,
      times: indexesWhere(times, (at) => at >= hand.from && at < hand.until),
      goesWith: indexesWhere(hands, (other) => hand.goesWith.includes(other.leadId)),
    })),
    places: places.map((place) => ({
      id: place._id,
      name: place.name,
      kind: (place.icon ?? categoryById(place.category)?.label ?? place.category).replace(/-/g, " "),
      closedAt: indexesWhere(times, (at) => openFor(place, at, 60, timeZone) === "closed"),
      tooFarFor: indexesWhere(hands, (hand) => !isNear(hand, place)),
    })),
  };
}

// ---------------------------------------------------------------------------
// One look
// ---------------------------------------------------------------------------

/** The AI's ideas for these hands. Null when it has been asked enough for now. */
async function askForIdeas(ctx: ActionCtx, brief: Brief): Promise<Idea[] | null> {
  const booked: boolean = await ctx.runMutation(internal.robots.bookCall, {});
  if (!booked) return null;
  const { rules, data } = writeBrief(brief);
  const answer = await askAi({
    messages: [
      { role: "system", content: rules },
      { role: "user", content: data },
    ],
    room: ANSWER_ROOM,
    temperature: 0.7,
    patienceMs: PATIENCE_MS,
  });
  return readIdeas(answer, brief);
}

/**
 * One robot, one area, one look. If the AI is down or talks nonsense, nothing
 * happens: the rest of the Lobby does not depend on it.
 */
export const roam = internalAction({
  args: { area: v.string() },
  returns: v.null(),
  handler: async (ctx, { area }): Promise<null> => {
    const look: Look | null = await ctx.runMutation(internal.robots.begin, { area });
    if (!look) return null;
    let waiting = worthAsking(look.hands);
    if (waiting.length === 0) return null;

    const timeZone = zoneAt(look.center.lat, look.center.lng);
    const times = startTimes(waiting, Date.now(), timeZone);
    const places = times.length > 0 ? await findPlaces(ctx, look, times, timeZone) : [];
    if (places.length === 0) return null;

    const plans: Id<"notions">[] = [];
    // First a plan for the many, then another look at the few left without one.
    for (const round of ["everyone", "left over"] as const) {
      const hands = worthAsking(waiting);
      if (hands.length === 0) break;
      let ideas: Idea[] | null;
      try {
        ideas = await askForIdeas(ctx, briefFor(hands, places, times, look));
      } catch (cause) {
        // Never the answer itself: it can repeat what people typed.
        console.warn(`Lobby robot, ${round}: ${cause instanceof Error ? cause.name : "error"}`);
        if (round === "everyone") {
          await ctx.runMutation(internal.robots.rest, { area });
          return null;
        }
        break;
      }
      if (ideas === null) {
        // Out of calls for now. These hands have not had their turn yet.
        if (round === "everyone") await ctx.runMutation(internal.robots.rest, { area });
        break;
      }
      for (const idea of ideas) {
        const made: { notionId: Id<"notions">; userIds: Id<"users">[] } | null = await ctx
          .runMutation(internal.robots.makePlan, idea)
          .catch((cause: unknown) => {
            console.warn(`Lobby robot could not make a plan: ${String(cause).slice(0, 200)}`);
            return null;
          });
        if (!made) continue;
        plans.push(made.notionId);
        waiting = waiting.filter((hand) => !made.userIds.includes(hand.leadId));
      }
    }

    // Whoever is still left may like to come along to something anyway.
    if (plans.length > 0) {
      const planned = new Set(waiting.map((hand) => hand.leadId));
      for (const leadId of planned) {
        await ctx.runMutation(internal.robots.bringIn, { leadId, notionIds: plans });
      }
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Making it real
// ---------------------------------------------------------------------------

/** The robot's own row. It has no way to sign in and never joins anything. */
async function robotId(ctx: MutationCtx): Promise<Id<"users">> {
  const robot = await ctx.db
    .query("users")
    .withIndex("by_is_robot", (q) => q.eq("isRobot", true))
    .first();
  return (
    robot?._id ??
    (await ctx.db.insert("users", { name: "A Rally robot", avatarSeed: "rally-robot", isRobot: true }))
  );
}

/** What this person passed on lately, so it is not put to them again. */
async function passedOn(ctx: Ctx, userId: Id<"users">, now: number) {
  const places = new Set<Id<"places">>();
  const kinds = new Set<string>();
  for (const state of ["declined", "withdrawn"] as const) {
    const invites = await ctx.db
      .query("notionInvites")
      .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", userId).eq("state", state))
      .order("desc")
      .take(20);
    for (const invite of invites) {
      if (invite.sentBy !== "robot" || invite.createdAt < now - SAME_PLACE_MS) continue;
      const placeId = (await ctx.db.get(invite.notionId))?.placeId;
      if (!placeId) continue;
      places.add(placeId);
      const place = await ctx.db.get(placeId);
      if (place && state === "declined" && (invite.respondedAt ?? 0) > now - SAME_KIND_MS) {
        kinds.add(outingKind(place));
      }
    }
  }
  return { places, kinds };
}

/** May all of this unit be asked to this place at this time? Not whether they fit together. */
async function suits(
  ctx: Ctx,
  unit: Unit,
  place: Doc<"places">,
  startsAt: number,
  now: number,
): Promise<boolean> {
  if (!isFreeAt(unit.hand, startsAt, now) || !inReach(unit.hand, place)) return false;
  for (const { user } of unit.people) {
    // You must be 19 to be let into a bar in BC: 18, and then another year.
    if (isAdultsOnly(place) && isUnder18(user.birthDate, now - 366 * DAY)) return false;
    const passed = await passedOn(ctx, user._id, now);
    if (passed.places.has(place._id) || passed.kinds.has(outingKind(place))) return false;
  }
  return true;
}

/** The business that pays to be listed at this place now, if there is one. */
async function hasSponsor(ctx: Ctx, place: Doc<"places">): Promise<boolean> {
  const here = await ctx.db
    .query("notions")
    .withIndex("by_state_and_lat", (q) =>
      q.eq("state", "open").gte("lat", place.lat - 0.001).lte("lat", place.lat + 0.001),
    )
    .take(100);
  return here.some(
    (notion) =>
      notion.sponsor !== undefined &&
      notion.placeId === place._id &&
      (notion.endsAt === undefined || notion.endsAt > Date.now()),
  );
}

const peopleIn = (units: Unit[]) => units.flatMap((unit) => unit.people.map(({ user }) => user._id));

/**
 * Checks one idea from top to bottom, trusting nothing the AI chose, and turns it
 * into a plan with invites. People who do not fit are left out for the next
 * round; if too few are left, or no place is allowed, nothing is made.
 */
export const makePlan = internalMutation({
  args: {
    leadIds: v.array(v.id("users")),
    placeIds: v.array(v.id("places")),
    startsAt: v.number(),
    minutes: v.number(),
    minYeses: v.union(v.number(), v.null()),
    title: v.string(),
    blurb: v.string(),
    reason: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({ notionId: v.id("notions"), userIds: v.array(v.id("users")) }),
  ),
  handler: async (ctx, idea) => {
    const now = Date.now();
    const { startsAt } = idea;
    // A little under the soonest offered, for the time the AI took to think.
    if (startsAt < now + SOONEST_START_MS - 5 * MINUTE || startsAt > now + LATEST_START_MS) return null;

    // Who may be together. In the AI's order, and a party whole or not at all.
    const matched: Unit[] = [];
    for (const leadId of new Set(idea.leadIds)) {
      const hand = await handOf(ctx, leadId);
      const unit = isHandUp(hand, now) ? await wholeUnit(ctx, hand, now) : null;
      if (!unit || peopleIn(matched).some((id) => peopleIn([unit]).includes(id))) continue;
      const group = peopleIn([...matched, unit]);
      if (group.length <= MAX_GROUP && (await mayMatch(ctx, group))) matched.push(unit);
    }

    // Where. A sponsor only settles a tie between places that suit as many people.
    let best: { place: Doc<"places">; units: Unit[]; sponsored: boolean; minutes: number } | null = null;
    for (const placeId of idea.placeIds) {
      const place = await ctx.db.get(placeId);
      if (!place || !(await mayRobotUse(ctx, place))) continue;
      const timeZone = zoneAt(place.lat, place.lng);
      const minutes = [idea.minutes, 60].find((m) => openFor(place, startsAt, m, timeZone) !== "closed");
      if (minutes === undefined) continue;
      const units: Unit[] = [];
      for (const unit of matched) if (await suits(ctx, unit, place, startsAt, now)) units.push(unit);
      const sponsored = await hasSponsor(ctx, place);
      const [size, bestSize] = [peopleIn(units).length, best ? peopleIn(best.units).length : 0];
      if (size > bestSize || (best && size === bestSize && sponsored && !best.sponsored)) {
        best = { place, units, sponsored, minutes };
      }
    }
    if (!best) return null;
    const { place, units, sponsored, minutes } = best;
    const userIds = peopleIn(units);
    if (userIds.length < MIN_YESES_MIN) return null;
    if (units.every((unit) => unit.hand.isDemo)) return null;
    // The last word, on exactly the people who will be asked.
    if (!(await mayMatch(ctx, userIds))) return null;

    const typed = units.map((unit) => unit.hand.freeText);
    const names = units.flatMap((unit) => unit.people.map(({ user }) => user.name ?? ""));
    const say = (text: string, max: number) =>
      wordsForAi(text, names) === wordsForAi(text, []) ? fitToShow(text, max, typed) : null;
    const mood = commonMood(units);
    const timeZone = zoneAt(place.lat, place.lng);
    const blurb = say(idea.blurb, SENTENCE_MAX) ?? `A few people from the Lobby, at ${place.name}.`;
    const hoursNote =
      openFor(place, startsAt, minutes, timeZone) === "unknown"
        ? " Rally doesn’t know its opening hours, so check before you go."
        : "";
    const meters = units.map((unit) => haversineMeters(unit.hand.lat, unit.hand.lng, place.lat, place.lng));
    const walkMinutes = Math.max(1, Math.round(meters.reduce((a, b) => a + b, 0) / meters.length / 80));

    const fromUserId = await robotId(ctx);
    const notionId = await insertNotion(ctx, {
      title: say(idea.title, TITLE_MAX) ?? `${moodById(mood)?.emoji ?? "👋"} Meet at ${place.name}`.slice(0, 80),
      blurb: blurb.replace(/[\p{L}\p{N}]$/u, "$&.") + hoursNote,
      mood,
      placeName: place.name,
      placeId: place._id,
      placeAddress: place.address,
      lat: place.lat,
      lng: place.lng,
      startsAt,
      endsAt: startsAt + minutes * MINUTE,
      walkMinutes,
      leaveInMinutes: leaveInMinutesFor(startsAt, walkMinutes, now),
      type: "private",
      origin: "ai",
      createdBy: fromUserId,
      awaitingOwner: true,
      invitedUserIds: [],
      minYeses: sensibleMinimum(idea.minYeses, userIds.length),
      answerBy: answerTime(startsAt, now),
    });
    const reason = say(idea.reason, SENTENCE_MAX) ?? "You all have a hand up in the Lobby at the same time.";
    for (const toUserId of userIds) {
      const outcome = await sendInvite(ctx, { notionId, fromUserId, toUserId, sentBy: "robot", reason, sponsored });
      // All of it or none of it: this undoes the plan and the invites so far.
      if (outcome !== "sent") throw new Error(`An invite was ${outcome}`);
    }
    return { notionId, userIds };
  },
});

/** The AI's minimum if it can work for this group, or just over half of them. */
function sensibleMinimum(asked: number | null, people: number): number {
  const fits = asked !== null && Number.isInteger(asked) && asked >= MIN_YESES_MIN && asked <= people;
  return fits ? asked : Math.max(MIN_YESES_MIN, Math.ceil((people + 1) / 2));
}

/** Half of the time left, but never more than half a day or in the last ten minutes. */
function answerTime(startsAt: number, now: number): number {
  return Math.min(startsAt - 10 * MINUTE, now + Math.min(12 * HOUR, (startsAt - now) / 2));
}

/** The mood most of them share. "Surprise me" goes along with any other. */
function commonMood(units: Unit[]): string {
  const counts = new Map<string, number>();
  for (const { hand, people } of units) {
    if (hand.mood !== "surprise") counts.set(hand.mood, (counts.get(hand.mood) ?? 0) + people.length);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "surprise";
}

/**
 * Invites someone no plan was made for to one of the robot's plans, since they can
 * always say no. Every rule still holds, except that it need not be their mood.
 */
export const bringIn = internalMutation({
  args: { leadId: v.id("users"), notionIds: v.array(v.id("notions")) },
  returns: v.boolean(),
  handler: async (ctx, { leadId, notionIds }) => {
    const now = Date.now();
    const hand = await handOf(ctx, leadId);
    const unit = isHandUp(hand, now) ? await wholeUnit(ctx, hand, now) : null;
    if (!unit) return false;
    for (const notionId of notionIds) {
      const notion = await ctx.db.get(notionId);
      const place = notion?.placeId && (await ctx.db.get(notion.placeId));
      if (!place || notion.state !== "open" || !notion.awaitingOwner || !notion.startsAt) continue;
      if (!(await suits(ctx, unit, place, notion.startsAt, now))) continue;
      const invites = await ctx.db
        .query("notionInvites")
        .withIndex("by_notion_and_state", (q) => q.eq("notionId", notionId).eq("state", "pending"))
        .collect();
      const together = [...invites.map((invite) => invite.toUserId), ...peopleIn([unit])];
      if (together.length > MAX_GROUP || !(await mayMatch(ctx, together))) continue;
      for (const toUserId of peopleIn([unit])) {
        const outcome = await sendInvite(ctx, {
          notionId,
          fromUserId: notion.createdBy,
          toUserId,
          sentBy: "robot",
          reason: "It may not be quite what you asked for, but there’s room for you if you like the sound of it.",
          sponsored: invites.some((invite) => invite.sponsored),
        });
        if (outcome !== "sent") throw new Error(`An invite was ${outcome}`);
      }
      return true;
    }
    return false;
  },
});
