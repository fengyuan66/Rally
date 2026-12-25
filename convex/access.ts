import { ConvexError, v } from "convex/values";
import { internalQuery, MutationCtx, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { isUnder18 } from "../lib/age";

// The one place that decides who may see, invite, join or be matched with whom.
// Every list, invite and robot goes through here. The rules:
//
// - Blocked, in either direction: never shown to or put with each other.
// - Under 18, or no birth date: only ever with friends, whatever they chose. They
//   can join a plan when everyone in it is their friend, and nobody who is not
//   their friend can join it afterwards.
// - A raised hand is open to anyone (the default), friends only, strangers only,
//   or a custom list.
//
// Three questions, from weakest to strictest:
//   mayMeet         may these two be together at all? (blocks, under 18)
//   mayJoin         may this person be added to this group? (mayMeet with each)
//   mayMatch        may a robot put these two together? (mayMeet, both hands up,
//                   and each hand open to the other)
//
// These read the clock inside queries, which Convex advises against. Passing the
// time in would let a client claim to be an adult early, so it stays here.

type Ctx = QueryCtx | MutationCtx;
type User = Doc<"users">;
type Hand = Doc<"statuses">;

/** A hand from before the Lobby goes down this long after it was last raised. */
export const HAND_STALE_MS = 30 * 60 * 1000;

/**
 * The only thing a refused person is told. It is the same whether the cause is
 * age or a block, so it never gives away who is under 18 or who blocked whom.
 */
export const PLAN_REFUSAL = "This plan is only open to friends of everyone in it.";
const NO_BIRTH_DATE_HINT =
  " You haven’t added your birth date yet, so for now you can only join plans with friends. Add it in your profile.";

export function isAdult(user: User | null): boolean {
  return user !== null && !isUnder18(user.birthDate);
}

// ---------------------------------------------------------------------------
// Friends and blocks
// ---------------------------------------------------------------------------

/** The friendship row between two people, whoever asked first. */
export async function friendshipBetween(
  ctx: Ctx,
  a: Id<"users">,
  b: Id<"users">,
): Promise<Doc<"friendships"> | null> {
  for (const [from, to] of [[a, b], [b, a]]) {
    const row = await ctx.db
      .query("friendships")
      .withIndex("by_from_user_and_to_user", (q) => q.eq("fromUserId", from).eq("toUserId", to))
      .unique();
    if (row) return row;
  }
  return null;
}

export async function areFriends(ctx: Ctx, a: Id<"users">, b: Id<"users">): Promise<boolean> {
  return (await friendshipBetween(ctx, a, b))?.state === "accepted";
}

/** True if either person blocked the other. */
export async function isBlocked(ctx: Ctx, a: Id<"users">, b: Id<"users">): Promise<boolean> {
  for (const [blocker, blocked] of [[a, b], [b, a]]) {
    const row = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", blocker).eq("blockedId", blocked))
      .unique();
    if (row) return true;
  }
  return false;
}

/**
 * One person with their friends and blocks already loaded, so a list can be
 * checked against them without asking the database about each pair again.
 */
export type Circle = {
  user: User;
  adult: boolean;
  friends: Set<Id<"users">>;
  /** Blocked in either direction. */
  blocked: Set<Id<"users">>;
};

export async function loadCircle(ctx: Ctx, userId: Id<"users">): Promise<Circle> {
  const user = await ctx.db.get(userId);
  if (!user) throw new Error("That person no longer exists");

  // Read in full, not .take(n): a missed row would let a blocked person through.
  // convex/friends.ts caps how many of each a person can have.
  const [asked, wasAsked, blocking, blockedBy] = await Promise.all([
    ctx.db
      .query("friendships")
      .withIndex("by_from_user_and_state", (q) => q.eq("fromUserId", userId).eq("state", "accepted"))
      .collect(),
    ctx.db
      .query("friendships")
      .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", userId).eq("state", "accepted"))
      .collect(),
    ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", userId))
      .collect(),
    ctx.db
      .query("blocks")
      .withIndex("by_blocked", (q) => q.eq("blockedId", userId))
      .collect(),
  ]);

  return {
    user,
    adult: isAdult(user),
    friends: new Set([...asked.map((f) => f.toUserId), ...wasAsked.map((f) => f.fromUserId)]),
    blocked: new Set([...blocking.map((b) => b.blockedId), ...blockedBy.map((b) => b.blockerId)]),
  };
}

// ---------------------------------------------------------------------------
// Being together
// ---------------------------------------------------------------------------

/** May these two be shown to or put with each other at all? */
export function mayMeet(circle: Circle, other: User | null): boolean {
  if (!other) return false;
  if (other._id === circle.user._id) return true;
  if (circle.blocked.has(other._id)) return false;
  if (circle.friends.has(other._id)) return true;
  return circle.adult && isAdult(other);
}

/**
 * May this person be added to a group of these people? Robots are skipped: they
 * are not people, so they are nobody's stranger.
 */
export async function mayJoin(
  ctx: Ctx,
  circle: Circle,
  groupIds: Iterable<Id<"users">>,
): Promise<boolean> {
  for (const id of groupIds) {
    const other = await ctx.db.get(id);
    if (other?.isRobot) continue;
    // A deleted account cannot be met, but should not lock the others out.
    if (other && !mayMeet(circle, other)) return false;
  }
  return true;
}

export async function memberIds(ctx: Ctx, notionId: Id<"notions">): Promise<Id<"users">[]> {
  const rows = await ctx.db
    .query("members")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  return rows.map((row) => row.userId);
}

/**
 * Why this person may not join this Notion, or null if they may. Someone already
 * in it is never refused. Covers blocks and under 18 only; convex/notions.ts
 * checks whether it is full, closed or over.
 */
export async function joinRefusal(
  ctx: Ctx,
  circle: Circle,
  notionId: Id<"notions">,
): Promise<string | null> {
  const group = await memberIds(ctx, notionId);
  if (group.includes(circle.user._id) || (await mayJoin(ctx, circle, group))) return null;
  // Only about the caller themselves, so it gives nobody else away.
  return PLAN_REFUSAL + (circle.user.birthDate ? "" : NO_BIRTH_DATE_HINT);
}

/** Throws unless this person may join. Call it before every new membership. */
export async function assertMayJoin(ctx: Ctx, userId: Id<"users">, notionId: Id<"notions">) {
  const refusal = await joinRefusal(ctx, await loadCircle(ctx, userId), notionId);
  if (refusal) throw new ConvexError(refusal);
}

/** Is anyone in this group not this person's friend? Decides the safety note. */
export function hasStrangers(circle: Circle, groupIds: Iterable<Id<"users">>): boolean {
  for (const id of groupIds) {
    if (id !== circle.user._id && !circle.friends.has(id)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Raised hands
// ---------------------------------------------------------------------------

export async function handOf(ctx: Ctx, userId: Id<"users">): Promise<Hand | null> {
  return await ctx.db
    .query("statuses")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

export function isHandUp(hand: Hand | null, now = Date.now()): hand is Hand {
  if (!hand?.active) return false;
  if (hand.expiresAt !== undefined) return hand.expiresAt > now;
  return hand.isDemo === true || hand.lastSeenAt >= now - HAND_STALE_MS;
}

/** What the hand's owner chose. On its own this is not enough: use maySeeHand. */
function handAdmits(hand: Hand, otherId: Id<"users">, isFriend: boolean): boolean {
  switch (hand.openTo ?? "anyone") {
    case "anyone":
      return true;
    case "friends":
      return isFriend;
    case "strangers":
      return !isFriend;
    case "custom":
      return hand.openToUserIds?.includes(otherId) ?? false;
  }
}

/** May this person see that raised hand? `owner` is the hand's own user row. */
export function maySeeHand(
  viewer: Circle,
  hand: Hand,
  owner: User | null,
  now = Date.now(),
): boolean {
  if (!isHandUp(hand, now) || !mayMeet(viewer, owner)) return false;
  return handAdmits(hand, viewer.user._id, viewer.friends.has(hand.userId));
}

/**
 * May a robot put all of these people in one plan? Every pair must be allowed to
 * meet, everyone must have a hand up, and every hand must be open to the others.
 * People in the same party chose each other, so their hands are not compared.
 */
export async function mayMatch(ctx: Ctx, userIds: Id<"users">[]): Promise<boolean> {
  const people: { circle: Circle; hand: Hand }[] = [];
  for (const userId of new Set(userIds)) {
    const hand = await handOf(ctx, userId);
    if (!isHandUp(hand)) return false;
    people.push({ circle: await loadCircle(ctx, userId), hand });
  }
  for (const a of people) {
    for (const b of people) {
      if (a === b) continue;
      if (!mayMeet(a.circle, b.circle.user)) return false;
      const sameParty = a.hand.partyId !== undefined && a.hand.partyId === b.hand.partyId;
      if (!sameParty && !maySeeHand(a.circle, b.hand, b.circle.user)) return false;
    }
  }
  return true;
}

/** `mayMatch` for an action, such as the robot job, which cannot read the database. */
export const checkMatch = internalQuery({
  args: { userIds: v.array(v.id("users")) },
  returns: v.boolean(),
  handler: async (ctx, { userIds }) => await mayMatch(ctx, userIds),
});

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

/**
 * May this person be sent an invite to this Notion? They must be allowed to join
 * it as it stands, and:
 * - from a person, or a helper acting for one: they are friends, or the invited
 *   person has a hand up that is open to the sender;
 * - from a lobby robot acting alone: they have a hand up that is open to everyone
 *   already in the plan.
 */
export async function mayInvite(
  ctx: Ctx,
  args: {
    notionId: Id<"notions">;
    fromUserId: Id<"users">;
    toUserId: Id<"users">;
    sentBy: Doc<"notionInvites">["sentBy"];
  },
): Promise<boolean> {
  if (args.fromUserId === args.toUserId) return false;
  const target = await ctx.db.get(args.toUserId);
  if (!target || target.isRobot) return false;

  const circle = await loadCircle(ctx, args.toUserId);
  const group = await memberIds(ctx, args.notionId);
  if (!(await mayJoin(ctx, circle, group))) return false;

  const hand = await handOf(ctx, args.toUserId);
  if (args.sentBy === "robot") {
    return isHandUp(hand) && group.every((id) => handAdmits(hand, id, circle.friends.has(id)));
  }
  // Checked as well as the group, because the sender may not be in it.
  if (!mayMeet(circle, await ctx.db.get(args.fromUserId))) return false;
  if (circle.friends.has(args.fromUserId)) return true;
  return isHandUp(hand) && handAdmits(hand, args.fromUserId, false);
}
