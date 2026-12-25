import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, MutationCtx, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { handOf, isHandUp, loadCircle, mayJoin, mayMeet } from "./access";
import { partyMemberIds, partyOf } from "./hands";
import { publicProfile, requireUserId } from "./identity";
import { notify } from "./notifications";
import { PARTY_MAX } from "../lib/lobby";

// Friends going into the Lobby together. Everyone agrees to join, and from then on
// they share one raised hand: whoever raises, changes or lowers it does so for all
// of them (convex/statuses.ts). Saying yes to a plan stays each person's own choice.

/** A party nobody has a hand up in is over after this long. */
const PARTY_LASTS_MS = 24 * 60 * 60 * 1000;
const INVITES_SHOWN = 20;

/** Like PLAN_REFUSAL in convex/access.ts: it never says whose age or block it is. */
export const PARTY_REFUSAL = "This party is only open to friends of everyone in it.";

const partyOutcome = v.union(
  v.literal("sent"),
  v.literal("already_in"),
  v.literal("already_invited"),
  v.literal("full"),
  v.literal("not_allowed"),
);
export type PartyOutcome = "sent" | "already_in" | "already_invited" | "full" | "not_allowed";

async function memberRow(ctx: MutationCtx, partyId: Id<"parties">, userId: Id<"users">) {
  return await ctx.db
    .query("partyMembers")
    .withIndex("by_party_and_user", (q) => q.eq("partyId", partyId).eq("userId", userId))
    .unique();
}

async function invitedRows(ctx: MutationCtx, partyId: Id<"parties">) {
  return await ctx.db
    .query("partyMembers")
    .withIndex("by_party_and_state", (q) => q.eq("partyId", partyId).eq("state", "invited"))
    .collect();
}

async function inNotion(ctx: MutationCtx, notionId: Id<"notions">, userId: Id<"users">) {
  const row = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
    .unique();
  return row !== null;
}

/** The caller's party, made on the spot if they have none. */
async function ensureParty(
  ctx: MutationCtx,
  userId: Id<"users">,
  fromNotionId?: Id<"notions">,
): Promise<Id<"parties">> {
  const current = await partyOf(ctx, userId);
  if (current) return current._id;
  const now = Date.now();
  const partyId = await ctx.db.insert("parties", {
    createdBy: userId,
    state: "forming",
    fromNotionId,
    createdAt: now,
  });
  await ctx.db.insert("partyMembers", { partyId, userId, state: "in", createdAt: now });
  // A hand already up is what friends will join.
  const hand = await handOf(ctx, userId);
  if (hand) await ctx.db.patch(hand._id, { partyId });
  await ctx.scheduler.runAfter(PARTY_LASTS_MS, internal.parties.endIfIdle, { partyId });
  return partyId;
}

/**
 * Asks people to join someone's party. You can ask your friends or, with
 * `fromNotionId`, anyone who was in that Notion with you (J8). They must be
 * allowed to meet everyone already in the party.
 */
export async function inviteToParty(
  ctx: MutationCtx,
  args: { fromUserId: Id<"users">; toUserIds: Id<"users">[]; fromNotionId?: Id<"notions"> },
): Promise<{ userId: Id<"users">; outcome: PartyOutcome }[]> {
  const { fromUserId, fromNotionId } = args;
  const sender = await loadCircle(ctx, fromUserId);
  const sharedNotion = fromNotionId && (await inNotion(ctx, fromNotionId, fromUserId));
  const results: { userId: Id<"users">; outcome: PartyOutcome }[] = [];

  for (const userId of new Set(args.toUserIds)) {
    const outcome = await inviteOne(userId);
    results.push({ userId, outcome });
  }
  return results;

  async function inviteOne(userId: Id<"users">): Promise<PartyOutcome> {
    if (userId === fromUserId) return "already_in";
    const knows =
      sender.friends.has(userId) ||
      (sharedNotion === true && (await inNotion(ctx, fromNotionId!, userId)));
    const target = await ctx.db.get(userId);
    if (!knows || !target || target.isRobot || !mayMeet(sender, target)) return "not_allowed";

    const party = await partyOf(ctx, fromUserId);
    const members = party ? await partyMemberIds(ctx, party._id) : [fromUserId];
    if (members.includes(userId)) return "already_in";
    if (!(await mayJoin(ctx, await loadCircle(ctx, userId), members))) return "not_allowed";

    const earlier = party && (await memberRow(ctx, party._id, userId));
    // Someone who said no is not asked again for the same party.
    if (earlier && earlier.state !== "left") return "already_invited";
    const waiting = party ? (await invitedRows(ctx, party._id)).length : 0;
    if (members.length + waiting >= PARTY_MAX) return "full";

    const now = Date.now();
    if (earlier) {
      await ctx.db.patch(earlier._id, { state: "invited", createdAt: now, respondedAt: undefined });
    } else {
      const partyId = party?._id ?? (await ensureParty(ctx, fromUserId, fromNotionId));
      await ctx.db.insert("partyMembers", { partyId, userId, state: "invited", createdAt: now });
    }
    await notify(ctx, {
      userId,
      kind: "party",
      text: `${sender.user.name ?? "Someone"} wants you in their party in the Lobby.`,
      link: "/lobby",
      fromUserId,
    });
    return "sent";
  }
}

/** Ends a party that has nobody left to be in it with. */
async function endIfAlone(ctx: MutationCtx, partyId: Id<"parties">) {
  const members = await partyMemberIds(ctx, partyId);
  if (members.length > 1) return;
  if (members.length === 1 && (await invitedRows(ctx, partyId)).length > 0) return;
  await endParty(ctx, partyId);
}

/** Everyone is on their own again. Whoever has a hand up keeps it, for themselves. */
async function endParty(ctx: MutationCtx, partyId: Id<"parties">) {
  await ctx.db.patch(partyId, { state: "ended" });
  for (const state of ["in", "invited"] as const) {
    const rows = await ctx.db
      .query("partyMembers")
      .withIndex("by_party_and_state", (q) => q.eq("partyId", partyId).eq("state", state))
      .collect();
    for (const row of rows) await ctx.db.patch(row._id, { state: "left" });
  }
  const hands = await ctx.db
    .query("statuses")
    .withIndex("by_party", (q) => q.eq("partyId", partyId))
    .collect();
  for (const hand of hands) await ctx.db.patch(hand._id, { partyId: undefined });
}

/** Takes someone out of their party. The hand was the party's, so theirs comes down. */
async function leaveParty(ctx: MutationCtx, userId: Id<"users">) {
  const party = await partyOf(ctx, userId);
  if (!party) return;
  const row = await memberRow(ctx, party._id, userId);
  if (row) await ctx.db.patch(row._id, { state: "left", respondedAt: Date.now() });
  const hand = await handOf(ctx, userId);
  if (hand?.partyId === party._id) {
    await ctx.db.patch(hand._id, {
      active: false,
      partyId: undefined,
      loweredByNotionId: undefined,
    });
  }
  await endIfAlone(ctx, party._id);
}

/**
 * For blocking and unfriending (convex/friends.ts): if these two are in one party
 * but may no longer meet, the one who did it leaves.
 */
export async function leaveIfApart(ctx: MutationCtx, userId: Id<"users">, otherId: Id<"users">) {
  const party = await partyOf(ctx, userId);
  if (!party || !(await partyMemberIds(ctx, party._id)).includes(otherId)) return;
  if (!mayMeet(await loadCircle(ctx, userId), await ctx.db.get(otherId))) {
    await leaveParty(ctx, userId);
  }
}

/** Ask friends into the caller's party. The first invite makes the party. */
export const invite = mutation({
  args: { userIds: v.array(v.id("users")) },
  returns: v.array(v.object({ userId: v.id("users"), outcome: partyOutcome })),
  handler: async (ctx, { userIds }) => {
    const fromUserId = await requireUserId(ctx);
    if (userIds.length > PARTY_MAX) {
      throw new ConvexError(`A party is at most ${PARTY_MAX} people.`);
    }
    return await inviteToParty(ctx, { fromUserId, toUserIds: userIds });
  },
});

/** Takes back an invite nobody has answered yet. */
export const uninvite = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const party = await partyOf(ctx, await requireUserId(ctx));
    const row = party && (await memberRow(ctx, party._id, userId));
    if (!row || row.state !== "invited") return;
    await ctx.db.delete(row._id);
    await endIfAlone(ctx, party._id);
  },
});

/** Yes puts the caller in the party, out of any other, and under its raised hand. */
export const respond = mutation({
  args: { partyId: v.id("parties"), yes: v.boolean() },
  handler: async (ctx, { partyId, yes }) => {
    const userId = await requireUserId(ctx);
    const party = await ctx.db.get(partyId);
    const row = await memberRow(ctx, partyId, userId);
    if (row?.state === "in" && yes) return; // A double tap.
    if (!party || party.state === "ended" || row?.state !== "invited") {
      throw new ConvexError("This party invite is no longer open.");
    }
    if (!yes) {
      await ctx.db.patch(row._id, { state: "declined", respondedAt: Date.now() });
      await endIfAlone(ctx, partyId);
      return;
    }

    // The party may have changed since the invite went out.
    const members = await partyMemberIds(ctx, partyId);
    const circle = await loadCircle(ctx, userId);
    if (!(await mayJoin(ctx, circle, members))) throw new ConvexError(PARTY_REFUSAL);
    if (members.length >= PARTY_MAX) throw new ConvexError("This party is full.");

    await leaveParty(ctx, userId);
    await ctx.db.patch(row._id, { state: "in", respondedAt: Date.now() });
    await ctx.db.patch(partyId, { state: "active" });
    await shareHand(ctx, partyId, members, userId);
    for (const memberId of members) {
      await notify(ctx, {
        userId: memberId,
        kind: "party",
        text: `${circle.user.name ?? "Someone"} is in your party.`,
        link: "/lobby",
        fromUserId: userId,
      });
    }
  },
});

/** Gives a new member the party's raised hand, or takes theirs down if it has none. */
async function shareHand(
  ctx: MutationCtx,
  partyId: Id<"parties">,
  members: Id<"users">[],
  userId: Id<"users">,
) {
  let shared: Doc<"statuses"> | null = null;
  for (const memberId of members) {
    const hand = await handOf(ctx, memberId);
    if (isHandUp(hand)) shared = hand;
  }
  const own = await handOf(ctx, userId);
  if (shared) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured off, deliberately dropped
    const { _id, _creationTime, loweredByNotionId: _plan, isDemo: _demo, ...fields } = shared;
    const row = { ...fields, userId, partyId };
    if (own) await ctx.db.patch(own._id, { ...row, loweredByNotionId: undefined });
    else await ctx.db.insert("statuses", row);
    if (row.expiresAt !== undefined) {
      await ctx.scheduler.runAt(row.expiresAt, internal.statuses.expire, { userId });
    }
  } else if (own) {
    await ctx.db.patch(own._id, { partyId, active: false, loweredByNotionId: undefined });
  }
}

export const leave = mutation({
  args: {},
  handler: async (ctx) => {
    await leaveParty(ctx, await requireUserId(ctx));
  },
});

/** Scheduled when a party is made, so an old one never raises anybody's hand again. */
export const endIfIdle = internalMutation({
  args: { partyId: v.id("parties") },
  handler: async (ctx, { partyId }) => {
    const party = await ctx.db.get(partyId);
    if (!party || party.state === "ended") return;
    const hands = await ctx.db
      .query("statuses")
      .withIndex("by_party", (q) => q.eq("partyId", partyId))
      .collect();
    // A hand taken down by a plan may still go back up.
    const lasting = hands.filter(
      (hand) => (hand.active || hand.loweredByNotionId) && isHandUp({ ...hand, active: true }),
    );
    if (lasting.length === 0) return await endParty(ctx, partyId);
    const until = Math.max(...lasting.map((hand) => hand.expiresAt ?? 0), Date.now() + 60 * 60_000);
    await ctx.scheduler.runAt(until + 60_000, internal.parties.endIfIdle, { partyId });
  },
});

/** The caller's party, and the parties they are asked to join. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const circle = await loadCircle(ctx, userId);
    const profiles = async (ids: Id<"users">[]) =>
      (await Promise.all(ids.map(async (id) => publicProfile(await ctx.db.get(id))))).filter(
        (user) => user !== null,
      );

    const party = await partyOf(ctx, userId);
    const waiting = party
      ? await ctx.db
          .query("partyMembers")
          .withIndex("by_party_and_state", (q) => q.eq("partyId", party._id).eq("state", "invited"))
          .collect()
      : [];

    const asked = await ctx.db
      .query("partyMembers")
      .withIndex("by_user_and_state", (q) => q.eq("userId", userId).eq("state", "invited"))
      .take(INVITES_SHOWN);
    const invites = [];
    for (const row of asked) {
      const members = await partyMemberIds(ctx, row.partyId);
      // Not shown while it could not be accepted, so it tells nobody anything.
      if (members.length === 0 || !(await mayJoin(ctx, circle, members))) continue;
      const hands = await Promise.all(members.map((id) => handOf(ctx, id)));
      const hand = hands.find((one) => isHandUp(one));
      invites.push({
        partyId: row.partyId,
        people: await profiles(members),
        // Saying yes puts the caller under this hand too, so say what it is.
        hand: hand ? { openTo: hand.openTo ?? "anyone", when: hand.when ?? "now" } : null,
      });
    }

    return {
      party: party && {
        _id: party._id,
        people: await profiles(await partyMemberIds(ctx, party._id)),
        waiting: await profiles(waiting.map((row) => row.userId)),
      },
      invites,
    };
  },
});
