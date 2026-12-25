import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, MutationCtx, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { handOf, isHandUp, loadCircle, mayInvite } from "./access";
import { haversineMeters, isPosition, latBand, roughArea } from "./geo";
import { visibleHands, visibleParty } from "./hands";
import { publicProfile, requireMember, requireUserId } from "./identity";
import { InviteOutcome, outcomeValidator, sendInvite } from "./invites";
import { VISIT_BEAT_MS } from "../lib/lobby";
import { clampSearchRadius } from "../lib/searchRadius";

// The Lobby: who is there, who is only looking, and inviting them to a plan.
// Raising a hand is in convex/statuses.ts and parties are in convex/parties.ts.

/** Groups of people shown at once. More than this is a crowd, not a room. */
const GROUPS_SHOWN = 60;
const MAX_INVITED_AT_ONCE = 50;

/** Someone looking around is gone after this long without a word. */
const VISIT_GONE_MS = 2.5 * VISIT_BEAT_MS;
/**
 * Lookers are counted over at least this far, so that asking about one spot after
 * another does not tell you which street a person is on.
 */
const LOOKERS_MIN_RADIUS_METERS = 3_000;
const LOOKERS_READ = 500;

/** Everyone the caller can see with a hand up around a point, parties together. */
export const around = query({
  args: { lat: v.number(), lng: v.number(), radiusMeters: v.number() },
  handler: async (ctx, { lat, lng, radiusMeters }) => {
    const viewer = await loadCircle(ctx, await requireUserId(ctx));
    const radius = clampSearchRadius(radiusMeters);
    const groups = await visibleHands(ctx, viewer, { lat, lng, radiusMeters: radius }, GROUPS_SHOWN);

    const reach = Math.max(radius, LOOKERS_MIN_RADIUS_METERS);
    const band = latBand(lat, reach);
    const visits = await ctx.db
      .query("lobbyVisits")
      .withIndex("by_lat", (q) => q.gte("lat", band.min).lte("lat", band.max))
      .take(LOOKERS_READ);
    const now = Date.now();
    const looking = visits.filter(
      (visit) =>
        visit.userId !== viewer.user._id &&
        visit.lastSeenAt > now - VISIT_GONE_MS &&
        haversineMeters(lat, lng, visit.lat, visit.lng) <= reach,
    );

    return {
      groups: groups.map(({ partyId, people, area, distanceMeters }) => ({
        /** Give this to `lobby.invite` to ask them as a party. */
        partyId,
        people: people.map(({ user }) => ({
          ...publicProfile(user)!,
          isFriend: viewer.friends.has(user._id),
        })),
        mood: people[0].hand.mood,
        freeText: people[0].hand.freeText,
        when: people[0].hand.when ?? ("now" as const),
        area,
        distanceMeters,
      })),
      /** How many people are only looking. Who they are is never sent. */
      lookers: looking.length,
    };
  },
});

/** "I'm looking around." Sent every VISIT_BEAT_MS while the Lobby is open. */
export const visit = mutation({
  args: { lat: v.number(), lng: v.number() },
  handler: async (ctx, { lat, lng }) => {
    const userId = await requireUserId(ctx);
    if (!isPosition(lat, lng)) throw new ConvexError("Rally couldn’t read where you are.");
    // Someone with a hand up is in the room, not at the door.
    if (isHandUp(await handOf(ctx, userId))) return await forgetVisit(ctx, userId);
    const row = { userId, ...roughArea(lat, lng), lastSeenAt: Date.now() };
    const earlier = await findVisit(ctx, userId);
    if (earlier) await ctx.db.patch(earlier._id, row);
    else await ctx.db.insert("lobbyVisits", row);
    await ctx.scheduler.runAfter(VISIT_GONE_MS + 1_000, internal.lobby.endVisit, { userId });
  },
});

export const stopLooking = mutation({
  args: {},
  handler: async (ctx) => {
    await forgetVisit(ctx, await requireUserId(ctx));
  },
});

/** Clears a visit whose browser went away without saying so. */
export const endVisit = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const row = await findVisit(ctx, userId);
    if (row && row.lastSeenAt <= Date.now() - VISIT_GONE_MS) await ctx.db.delete(row._id);
  },
});

async function findVisit(ctx: MutationCtx, userId: Id<"users">) {
  return await ctx.db
    .query("lobbyVisits")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

async function forgetVisit(ctx: MutationCtx, userId: Id<"users">) {
  const row = await findVisit(ctx, userId);
  if (row) await ctx.db.delete(row._id);
}

/**
 * Invites people from the Lobby to a Notion the caller is in, one by one or as a
 * party. A party is asked together or not at all: if one of them may not be
 * invited, nobody is. Each of them still answers for themselves.
 */
export const invite = mutation({
  args: {
    notionId: v.id("notions"),
    userIds: v.array(v.id("users")),
    partyIds: v.array(v.id("parties")),
  },
  returns: v.array(v.object({ userId: v.id("users"), outcome: outcomeValidator })),
  handler: async (ctx, { notionId, userIds, partyIds }) => {
    const fromUserId = await requireMember(ctx, notionId);
    const viewer = await loadCircle(ctx, fromUserId);
    const asked = new Map<Id<"users">, InviteOutcome>();
    const send = async (toUserId: Id<"users">) => {
      if (asked.has(toUserId)) return;
      if (asked.size >= MAX_INVITED_AT_ONCE) {
        throw new ConvexError(`Invite at most ${MAX_INVITED_AT_ONCE} people at a time.`);
      }
      const outcome = await sendInvite(ctx, { notionId, fromUserId, toUserId, sentBy: "person" });
      asked.set(toUserId, outcome);
    };

    for (const partyId of new Set(partyIds)) {
      const people = await visibleParty(ctx, viewer, partyId);
      let everyone = true;
      for (const toUserId of people) {
        const allowed = await mayInvite(ctx, { notionId, fromUserId, toUserId, sentBy: "person" });
        if (!allowed) everyone = false;
      }
      for (const userId of people) {
        if (everyone) await send(userId);
        else asked.set(userId, "not_allowed");
      }
    }
    for (const userId of new Set(userIds)) await send(userId);
    return [...asked].map(([userId, outcome]) => ({ userId, outcome }));
  },
});
