import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { handOf, isHandUp, loadCircle, mayJoin, mayMeet } from "./access";
import { isPosition, roughArea } from "./geo";
import { partyMemberIds, partyOf, planHolding, visibleHands } from "./hands";
import { publicProfile, requireUserId } from "./identity";
import { notify } from "./notifications";
import { PARTY_REFUSAL } from "./parties";
import { HAND_TEXT_MAX_LENGTH } from "../lib/lobby";
import { moodById } from "../lib/moods";
import { clampSearchRadius } from "../lib/searchRadius";
import { handExpiresAt, isTimeZone, whenById } from "../lib/when";

// The raised hand. One row per person; a party's rows always match, because every
// function here acts on the whole party. convex/hands.ts has the shared pieces.

/** How many people a hand can be open to by name. */
const OPEN_TO_MAX = 100;
/** Rows on the home map, unless fewer are asked for. */
const NEARBY_LIMIT = 50;

/** Everyone the caller's hand speaks for: their whole party, or just them. */
async function handGroup(ctx: Parameters<typeof partyOf>[0], userId: Id<"users">) {
  const party = await partyOf(ctx, userId);
  return {
    partyId: party?._id,
    userIds: party ? await partyMemberIds(ctx, party._id) : [userId],
  };
}

/**
 * Raises the caller's hand, or changes it, for their whole party. `timeZone` is
 * the browser's, so "tonight" ends on the person's own clock.
 */
export const raise = mutation({
  args: {
    openTo: v.union(
      v.literal("anyone"),
      v.literal("friends"),
      v.literal("strangers"),
      v.literal("custom"),
    ),
    /** Only with "custom". */
    openToUserIds: v.optional(v.array(v.id("users"))),
    when: v.union(v.literal("now"), v.literal("tonight"), v.literal("weekend")),
    timeZone: v.string(),
    mood: v.string(),
    freeText: v.string(),
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
  },
  returns: v.object({ expiresAt: v.number() }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const circle = await loadCircle(ctx, userId);
    if (!isPosition(args.lat, args.lng) || !Number.isFinite(args.radiusMeters)) {
      throw new ConvexError("Rally couldn’t read where you are.");
    }
    if (!isTimeZone(args.timeZone)) throw new ConvexError("Rally couldn’t read your time zone.");
    if (!moodById(args.mood)) throw new ConvexError("Pick a mood from the list.");

    let openToUserIds: Id<"users">[] | undefined;
    if (args.openTo === "custom") {
      const picked = [...new Set(args.openToUserIds ?? [])];
      if (picked.length > OPEN_TO_MAX) {
        throw new ConvexError(`Pick at most ${OPEN_TO_MAX} people.`);
      }
      const people = await Promise.all(picked.map((id) => ctx.db.get(id)));
      openToUserIds = people
        .filter((user) => user !== null && user._id !== userId && mayMeet(circle, user))
        .map((user) => user!._id);
      if (openToUserIds.length === 0) {
        throw new ConvexError("Pick at least one person your hand is open to.");
      }
    }

    const { partyId, userIds } = await handGroup(ctx, userId);
    for (const memberId of userIds) {
      // Someone's age or friends may have changed since the party formed.
      if (!(await mayJoin(ctx, await loadCircle(ctx, memberId), userIds))) {
        throw new ConvexError(PARTY_REFUSAL);
      }
    }

    const now = Date.now();
    const expiresAt = handExpiresAt(args.when, args.timeZone, now);
    const before = await handOf(ctx, userId);
    const isNews = !isHandUp(before) || (before.openTo ?? "anyone") !== args.openTo;
    for (const memberId of userIds) {
      const hand = memberId === userId ? before : await handOf(ctx, memberId);
      // A friend who is in a plan stays in it. If it falls through, they join in.
      const holding = memberId === userId ? null : await planHolding(ctx, hand);
      const row = {
        mood: args.mood,
        freeText: args.freeText.trim().slice(0, HAND_TEXT_MAX_LENGTH),
        // Only the area is kept, so the real position is not even stored.
        ...roughArea(args.lat, args.lng),
        radiusMeters: clampSearchRadius(args.radiusMeters),
        lastSeenAt: now,
        openTo: args.openTo,
        openToUserIds,
        when: args.when,
        expiresAt,
        partyId,
        active: holding === null,
        loweredByNotionId: holding?._id,
      };
      if (hand) await ctx.db.patch(hand._id, row);
      else await ctx.db.insert("statuses", { userId: memberId, ...row });
      await ctx.scheduler.runAt(expiresAt, internal.statuses.expire, { userId: memberId });

      if (memberId !== userId && isNews) {
        await notify(ctx, {
          userId: memberId,
          kind: "party",
          text: `${circle.user.name ?? "Someone"} raised your party’s hand for ${whenById(args.when)!.label.toLowerCase()}. ${OPEN_TO_NEWS[args.openTo]}`,
          link: "/lobby",
          fromUserId: userId,
        });
      }
    }

    // They are not just looking any more.
    const visit = await ctx.db
      .query("lobbyVisits")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (visit) await ctx.db.delete(visit._id);
    return { expiresAt };
  },
});

const OPEN_TO_NEWS = {
  anyone: "It’s open to anyone.",
  friends: "It’s open to friends only.",
  strangers: "It’s open to new people only.",
  custom: "It’s open to the people they picked.",
} as const;

/** Lowers the caller's hand, and their party's. No plan will put it back up. */
export const lower = mutation({
  args: {},
  handler: async (ctx) => {
    const { userIds } = await handGroup(ctx, await requireUserId(ctx));
    for (const userId of userIds) {
      const hand = await handOf(ctx, userId);
      if (hand) await ctx.db.patch(hand._id, { active: false, loweredByNotionId: undefined });
    }
  },
});

/** Scheduled for the moment a hand runs out, so everyone's screen updates by itself. */
export const expire = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const hand = await handOf(ctx, userId);
    if (!hand?.active) return;
    const { _id } = hand;
    // It may have been raised again since, for longer.
    if (!isHandUp(hand)) await ctx.db.patch(_id, { active: false });
  },
});

/** The caller's own hand, with the choices only they may see. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const hand = await handOf(ctx, await requireUserId(ctx));
    if (!hand) return null;
    const plan = await planHolding(ctx, hand);
    return {
      up: isHandUp(hand),
      mood: hand.mood,
      freeText: hand.freeText,
      openTo: hand.openTo ?? ("anyone" as const),
      openToUserIds: hand.openToUserIds ?? [],
      when: hand.when ?? ("now" as const),
      expiresAt: hand.expiresAt ?? null,
      // The plan that took it down. It goes back up if that plan falls through.
      loweredBy: plan && { _id: plan._id, title: plan.title },
    };
  },
});

/**
 * People with a hand up around a point, for the map. `lat` and `lng` are the
 * middle of an area of several hundred metres, never someone's position, and who
 * the hand is open to is left out. Add no field here without asking who sees it.
 */
export const nearby = query({
  args: {
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const viewer = await loadCircle(ctx, await requireUserId(ctx));
    const limit = Math.min(args.limit ?? NEARBY_LIMIT, NEARBY_LIMIT);
    const groups = await visibleHands(ctx, viewer, args, limit);
    return groups
      .flatMap(({ people, area }) =>
        people.map(({ hand, user }) => ({
          status: { _id: hand._id, mood: hand.mood, freeText: hand.freeText, ...area },
          user: publicProfile(user),
        })),
      )
      .slice(0, limit);
  },
});
