import { MutationCtx, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { Circle, handOf, isHandUp, mayMeet, maySeeHand } from "./access";
import { AREA_REACH_METERS, haversineMeters, latBand, roughArea } from "./geo";
import { hasEnded } from "./membership";

// Raised hands: putting one up and down, and finding the ones someone may see.
// A party has one hand between them, kept as one matching `statuses` row each.
// The functions people call are in convex/statuses.ts and convex/lobby.ts.

type Ctx = QueryCtx | MutationCtx;
type Hand = Doc<"statuses">;

/** Rows read for one search, before anything is filtered out. */
const HANDS_READ = 1000;

/** Everyone who agreed to be in this party. */
export async function partyMemberIds(ctx: Ctx, partyId: Id<"parties">): Promise<Id<"users">[]> {
  const rows = await ctx.db
    .query("partyMembers")
    .withIndex("by_party_and_state", (q) => q.eq("partyId", partyId).eq("state", "in"))
    .collect();
  return rows.map((row) => row.userId);
}

/** The party this person is in, or null. Nobody is in two. */
export async function partyOf(ctx: Ctx, userId: Id<"users">): Promise<Doc<"parties"> | null> {
  const row = await ctx.db
    .query("partyMembers")
    .withIndex("by_user_and_state", (q) => q.eq("userId", userId).eq("state", "in"))
    .first();
  return row && (await ctx.db.get(row.partyId));
}

// ---------------------------------------------------------------------------
// Up and down
// ---------------------------------------------------------------------------

/** The plan holding this hand down, if it still stands and its owner is still in it. */
export async function planHolding(ctx: Ctx, hand: Hand | null): Promise<Doc<"notions"> | null> {
  const notionId = hand?.loweredByNotionId;
  if (!notionId || !isHandUp({ ...hand, active: true })) return null;
  const membership = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", hand.userId))
    .unique();
  const notion = membership && (await ctx.db.get(notionId));
  return notion && notion.state !== "closed" && !hasEnded(notion) ? notion : null;
}

/** Takes a hand down because its owner is in a plan now. It can go back up. */
export async function lowerForPlan(
  ctx: MutationCtx,
  userId: Id<"users">,
  notionId: Id<"notions">,
) {
  const hand = await handOf(ctx, userId);
  if (isHandUp(hand)) await ctx.db.patch(hand._id, { active: false, loweredByNotionId: notionId });
}

/**
 * A plan fell through: puts back up the hands it took down, unless their time has
 * run out or their owner has left the plan or is in another one by now. Returns
 * whose hands are up again.
 */
export async function putBackUp(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  stillIn: Id<"users">[],
): Promise<Set<Id<"users">>> {
  const lowered = await ctx.db
    .query("statuses")
    .withIndex("by_lowered_by_notion", (q) => q.eq("loweredByNotionId", notionId))
    .collect();
  const back = new Set<Id<"users">>();
  for (const hand of lowered) {
    const inTime = isHandUp({ ...hand, active: true });
    if (!inTime || !stillIn.includes(hand.userId)) {
      await ctx.db.patch(hand._id, { loweredByNotionId: undefined });
      continue;
    }
    const otherPlan = await laterPlan(ctx, hand.userId, notionId);
    if (otherPlan) {
      await ctx.db.patch(hand._id, { loweredByNotionId: otherPlan });
      continue;
    }
    await ctx.db.patch(hand._id, { active: true, loweredByNotionId: undefined });
    back.add(hand.userId);
  }
  return back;
}

/** A plan this person said yes to after that one, and that still stands. */
async function laterPlan(ctx: MutationCtx, userId: Id<"users">, notionId: Id<"notions">) {
  const memberships = await ctx.db
    .query("members")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(20);
  for (const membership of memberships) {
    if (membership.notionId === notionId) return null;
    const notion = await ctx.db.get(membership.notionId);
    if (notion && notion.state !== "closed" && !hasEnded(notion)) return notion._id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Who is there
// ---------------------------------------------------------------------------

export type HandGroup = {
  /** Set when these people go together. */
  partyId: Id<"parties"> | null;
  people: { hand: Hand; user: Doc<"users"> }[];
  /** The middle of their area. Never their position. */
  area: { lat: number; lng: number };
  /** From the point searched around to the middle of their area. */
  distanceMeters: number;
};

/** One person's hand, or their whole party's, if the viewer may see all of it. */
async function visibleGroup(
  ctx: Ctx,
  viewer: Circle,
  hand: Hand,
): Promise<{ partyId: Id<"parties"> | null; people: HandGroup["people"] } | null> {
  const members = hand.partyId ? await partyMemberIds(ctx, hand.partyId) : [];
  const ids = members.includes(hand.userId) ? members : [hand.userId];
  if (ids.includes(viewer.user._id)) return null;

  const people: HandGroup["people"] = [];
  for (const id of ids) {
    const user = await ctx.db.get(id);
    // The rules hold for everyone in the party, whoever raised the hand. Someone
    // whose own hand is down still counts, so that inviting the others never
    // leads to someone the viewer may not meet.
    if (!user || !mayMeet(viewer, user)) return null;
    const theirs = id === hand.userId ? hand : await handOf(ctx, id);
    if (!isHandUp(theirs)) continue;
    if (!maySeeHand(viewer, theirs, user)) return null;
    people.push({ hand: theirs, user });
  }
  return people.length > 0 ? { partyId: people.length > 1 ? hand.partyId! : null, people } : null;
}

/**
 * The raised hands this person may see around a point, nearest first. Every list
 * of raised hands is made here. `convex/access.ts` holds the rules.
 *
 * A plain latitude band and distance check, not the geospatial component: see
 * plan.md section 6 for why that is deferred.
 */
export async function visibleHands(
  ctx: Ctx,
  viewer: Circle,
  around: { lat: number; lng: number; radiusMeters: number },
  limit: number,
): Promise<HandGroup[]> {
  // The band is read by stored position, so it is widened by an area's reach:
  // what is inside is then decided by the area alone, and gives nothing else away.
  const band = latBand(around.lat, around.radiusMeters + AREA_REACH_METERS);
  const inBand = await ctx.db
    .query("statuses")
    .withIndex("by_active_and_lat", (q) =>
      q.eq("active", true).gte("lat", band.min).lte("lat", band.max),
    )
    .take(HANDS_READ);

  const nearest = inBand
    .map((hand) => {
      const area = roughArea(hand.lat, hand.lng);
      const distance = haversineMeters(around.lat, around.lng, area.lat, area.lng);
      return { hand, area, distanceMeters: Math.round(distance) };
    })
    .filter(({ distanceMeters }) => distanceMeters <= around.radiusMeters)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);

  const groups: HandGroup[] = [];
  const seen = new Set<Id<"users">>([viewer.user._id]);
  for (const { hand, area, distanceMeters } of nearest) {
    if (groups.length >= limit) break;
    if (seen.has(hand.userId)) continue;
    const group = await visibleGroup(ctx, viewer, hand);
    seen.add(hand.userId);
    if (!group) continue;
    for (const { user } of group.people) seen.add(user._id);
    groups.push({ ...group, area, distanceMeters });
  }
  return groups;
}

/** The people of a party this viewer may see, or none if it is hidden from them. */
export async function visibleParty(
  ctx: Ctx,
  viewer: Circle,
  partyId: Id<"parties">,
): Promise<Id<"users">[]> {
  for (const userId of await partyMemberIds(ctx, partyId)) {
    const hand = await handOf(ctx, userId);
    if (!isHandUp(hand) || hand.partyId !== partyId) continue;
    const group = await visibleGroup(ctx, viewer, hand);
    return group ? group.people.map(({ user }) => user._id) : [];
  }
  return [];
}
