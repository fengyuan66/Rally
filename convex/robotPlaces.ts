import { QueryCtx, MutationCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { localTime, openStateAt } from "../lib/openingHours";
import { tileKey, tileXY } from "../lib/placeTiles";

// Where a lobby robot acting alone may send people: public places with other
// people around, and never remote trails or forests, even inside a park. It is
// decided here from the kind of place, whatever the AI says. Anything not listed
// is refused, so a new kind of place is never allowed by surprise.
//
// Plans made by a person, or by a helper for one, have no such limit.

type Ctx = QueryCtx | MutationCtx;
type Place = Doc<"places">;

/** Staffed or busy places. `icon` is the finer kind (scripts/places/categories.ts). */
const INDOOR = new Set([
  "cafe",
  "restaurant",
  "fast_food",
  "bakery",
  "ice_cream",
  "bar",
  "market",
  "games",
  "nightlife",
  "cinema",
  "library",
  "study",
  "culture",
  "grocery",
  "venue",
  "community",
]);
const INDOOR_SPORTS = new Set(["gym", "yoga-dance", "climbing-gym", "swimming-pool", "ice-rink"]);
/** "shop" also holds car dealers and hunting shops, so only these kinds. */
const SHOPS = new Set(["mall", "books-records", "craft-hobby", "toys-games", "thrift-vintage"]);
/** Kinds that are often out in the woods, though their category is fine. */
const OFTEN_REMOTE = new Set([
  "nature-reserve",
  "paintball",
  "disc-golf",
  "golf",
  "archery",
  "gear-rental",
  "sculpture-park",
  "festival-grounds",
]);
/** Only for people old enough to be let in (19 in BC). */
const ADULTS_ONLY = new Set(["bar", "nightlife"]);

/** An outdoor place whose name says it is wild, or a long way from anyone. */
const REMOTE_NAME =
  /\b(trails?|trailhead|hik(e|ing)|forest(ed)?|woods?|woodlands?|wilderness|backcountry|nature|natural|ecological|conservation|reserve|regional|provincial|national|mount(ain)?|mt|peak|summit|ridge|canyon|gorge|gulch|ravine|falls|creek|river|lake|watershed|bog|marsh|swamp|wetlands?|bluffs?|cliffs?|caves?|quarry|lookout|campground|camp|greenway|island)\b/i;

/** Is this kind of place all right for a robot? "outdoor" still has to be `isBuiltUp`. */
export function robotPlaceKind(place: Place): "indoor" | "outdoor" | null {
  const { category, icon = "" } = place;
  if (place.status === "retired" || OFTEN_REMOTE.has(icon)) return null;
  if (INDOOR.has(category)) return "indoor";
  if (category === "shop") return SHOPS.has(icon) ? "indoor" : null;
  if (category === "sports" && INDOOR_SPORTS.has(icon)) return "indoor";
  if (category === "park" || category === "sports") {
    return REMOTE_NAME.test(place.name) ? null : "outdoor";
  }
  // Beaches, viewpoints, landmarks and playgrounds among others.
  return null;
}

const BUILT_UP_METERS = 400;
const BUILT_UP_VENUES = 5;
const VENUES_READ_PER_TILE = 60;

/**
 * Is an outdoor place in the middle of town? It is if several cafes, shops and
 * the like are a few minutes' walk from the exact spot people would meet. The
 * middle of a big forested park has none, whatever the park is called.
 */
async function isBuiltUp(ctx: Ctx, place: Place): Promise<boolean> {
  const { x, y } = tileXY(place.lat, place.lng, 15);
  let venues = 0;
  for (const dx of [0, -1, 1]) {
    for (const dy of [0, -1, 1]) {
      const nearby = await ctx.db
        .query("places")
        .withIndex("by_tile15_and_rank", (q) => q.eq("tile15", tileKey(x + dx, y + dy)))
        .order("desc")
        .take(VENUES_READ_PER_TILE);
      for (const other of nearby) {
        if (robotPlaceKind(other) !== "indoor") continue;
        if (haversineMeters(place.lat, place.lng, other.lat, other.lng) > BUILT_UP_METERS) continue;
        if (++venues >= BUILT_UP_VENUES) return true;
      }
    }
  }
  return false;
}

/** May a robot acting alone send people here? */
export async function mayRobotUse(ctx: Ctx, place: Place | null): Promise<boolean> {
  const kind = place && robotPlaceKind(place);
  return kind === "indoor" || (kind === "outdoor" && (await isBuiltUp(ctx, place!)));
}

/** Is this spot really such a place, and not only labelled with the id of one? */
export async function isRobotPlace(
  ctx: Ctx,
  spot: { placeId?: Id<"places">; lat: number; lng: number },
): Promise<boolean> {
  const place = spot.placeId ? await ctx.db.get(spot.placeId) : null;
  if (!place || haversineMeters(place.lat, place.lng, spot.lat, spot.lng) > 50) return false;
  return await mayRobotUse(ctx, place);
}

export function isAdultsOnly(place: Place): boolean {
  return ADULTS_ONLY.has(place.category);
}

/** What sort of outing a place is, for telling whether two plans are much the same. */
export function outingKind(place: Place): string {
  return place.icon ?? place.category;
}

/** The latest hour an outdoor plan may start, so it is over before dark all month. */
function lastOutdoorHour(at: number, timeZone: string): number {
  const month = Number(new Intl.DateTimeFormat("en-US", { timeZone, month: "numeric" }).format(at));
  if (month >= 5 && month <= 8) return 18;
  return month === 3 || month === 4 || month === 9 || month === 10 ? 16 : 14;
}

/**
 * Whether people can be there for that long from `startsAt`. "unknown" means the
 * hours are not in our data, which is common, but the time is a usual one.
 */
export function openFor(
  place: Place,
  startsAt: number,
  minutes: number,
  timeZone: string,
): "open" | "unknown" | "closed" {
  const from = new Date(startsAt);
  // Every half hour, for places that close in the afternoon, and the last minute.
  for (let at = 0; at < minutes; at = at + 30 < minutes ? at + 30 : Math.max(at + 1, minutes - 1)) {
    const state = openStateAt(place.openingHours, new Date(startsAt + at * 60_000), timeZone);
    if (state === "closed") return "closed";
  }
  const hour = localTime(from, timeZone).minutes / 60;
  if (robotPlaceKind(place) === "outdoor") {
    return hour >= 9 && hour <= lastOutdoorHour(startsAt, timeZone) ? "open" : "closed";
  }
  if (openStateAt(place.openingHours, from, timeZone) === "open") return "open";
  return hour >= 10 && hour <= 20 ? "unknown" : "closed";
}
