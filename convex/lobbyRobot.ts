import { ConvexError, v } from "convex/values";
import { mutation, query, QueryCtx, MutationCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { handOf, isHandUp, loadCircle, mayMeet, maySeeHand, memberIds } from "./access";
import { hasAi } from "./ai";
import { publicProfile, requireUserId } from "./identity";
import { notify } from "./notifications";

// What the robot suggests to someone waiting in a quiet Lobby: asking friends who
// like the same thing (components/LobbyRobot.tsx). It never asks the AI, so it
// costs nothing. The robots that make plans are in convex/robots.ts.

type Ctx = QueryCtx | MutationCtx;

const FRIENDS_READ = 50;
const FRIENDS_SHOWN = 4;
const MAX_ASKED_AT_ONCE = 10;
/** A friend is asked again by the same person only after this long. */
const ASK_AGAIN_MS = 12 * 60 * 60_000;

/** The moods of plans this person was in and that happened, newest first. */
async function pastPlans(ctx: Ctx, userId: Id<"users">, limit: number): Promise<Doc<"notions">[]> {
  const memberships = await ctx.db
    .query("members")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .order("desc")
    .take(limit);
  const plans = await Promise.all(memberships.map((row) => ctx.db.get(row.notionId)));
  return plans.filter(
    (plan) => plan !== null && plan.state === "closed" && plan.planState !== "fell_through",
  ) as Doc<"notions">[];
}

async function askedLately(ctx: Ctx, friendId: Id<"users">, byId: Id<"users">, now: number) {
  const notices = await ctx.db
    .query("notifications")
    .withIndex("by_user", (q) => q.eq("userId", friendId))
    .order("desc")
    .take(50);
  return notices.some(
    (notice) =>
      notice.kind === "lobby" && notice.fromUserId === byId && notice.createdAt > now - ASK_AGAIN_MS,
  );
}

/** Friends the caller could ask along, the likeliest first. */
export const suggestion = query({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const me = await loadCircle(ctx, await requireUserId(ctx));
    const hand = await handOf(ctx, me.user._id);
    const myHand = isHandUp(hand, now) ? hand : null;
    const mood = myHand && myHand.mood !== "surprise" ? myHand.mood : null;
    const isMyMood = (other: string) => mood === null || other === mood;

    // What we did together is mine to know. What a friend did without me only
    // counts if they allowed it, and even then it is never said.
    const together = new Map<Id<"users">, number>();
    for (const plan of await pastPlans(ctx, me.user._id, 40)) {
      if (!isMyMood(plan.mood)) continue;
      for (const id of await memberIds(ctx, plan._id)) together.set(id, (together.get(id) ?? 0) + 1);
    }

    const ranked = [];
    for (const friendId of [...me.friends].slice(0, FRIENDS_READ)) {
      const friend = await ctx.db.get(friendId);
      if (!friend || !mayMeet(me, friend)) continue;
      // Asking someone my hand is not open to would lead them to an empty room.
      if (myHand && !maySeeHand(await loadCircle(ctx, friendId), myHand, me.user, now)) continue;
      const theirs = await handOf(ctx, friendId);
      const alsoUp =
        theirs !== null &&
        maySeeHand(me, theirs, friend, now) &&
        (isMyMood(theirs.mood) || theirs.mood === "surprise");
      const shared = together.get(friendId) ?? 0;
      const likely =
        friend.allowPastActivity === true &&
        mood !== null &&
        (await pastPlans(ctx, friendId, 20)).some((plan) => plan.mood === mood);
      ranked.push({
        friend,
        score: (alsoUp ? 100 : 0) + 10 * Math.min(shared, 9) + (likely ? 5 : 0),
        why: alsoUp ? ("hand_up" as const) : shared > 0 ? ("together" as const) : null,
        times: shared,
      });
    }
    ranked.sort((a, b) => b.score - a.score);

    return {
      mood,
      /** Robots that make plans are at work in this Lobby. */
      robotsAwake: hasAi(),
      friends: await Promise.all(
        ranked.slice(0, FRIENDS_SHOWN).map(async ({ friend, why, times }) => ({
          ...publicProfile(friend)!,
          why,
          times,
          asked: await askedLately(ctx, friend._id, me.user._id, now),
        })),
      ),
    };
  },
});

const UP_FOR: Record<string, string> = {
  food: "food",
  active: "something active",
  chaotic: "something chaotic",
  productive: "something productive",
  surprise: "anything",
};
const WHEN = { now: "now", tonight: "tonight", weekend: "this weekend" } as const;

/** Tells friends the caller is in the Lobby, once each. Returns how many were told. */
export const askFriends = mutation({
  args: { userIds: v.array(v.id("users")) },
  returns: v.number(),
  handler: async (ctx, { userIds }) => {
    const now = Date.now();
    const me = await loadCircle(ctx, await requireUserId(ctx));
    if (userIds.length > MAX_ASKED_AT_ONCE) {
      throw new ConvexError(`Ask at most ${MAX_ASKED_AT_ONCE} friends at a time.`);
    }
    const hand = await handOf(ctx, me.user._id);
    const myHand = isHandUp(hand, now) ? hand : null;
    const name = me.user.name ?? "A friend";
    const text = myHand
      ? `${name} is up for ${UP_FOR[myHand.mood] ?? "something"} ${WHEN[myHand.when ?? "now"]} and wonders if you are too. Raise your hand in the Lobby to join in.`
      : `${name} is looking around the Lobby and wonders if you’re up for something.`;

    let told = 0;
    for (const userId of new Set(userIds)) {
      if (!me.friends.has(userId) || !mayMeet(me, await ctx.db.get(userId))) continue;
      if (myHand && !maySeeHand(await loadCircle(ctx, userId), myHand, me.user, now)) continue;
      if (await askedLately(ctx, userId, me.user._id, now)) continue;
      const sent = await notify(ctx, {
        userId,
        kind: "lobby",
        text,
        link: "/lobby",
        fromUserId: me.user._id,
      });
      if (sent) told++;
    }
    return told;
  },
});
