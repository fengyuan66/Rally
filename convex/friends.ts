import { ConvexError, v } from "convex/values";
import { mutation, MutationCtx, query, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { friendshipBetween, isBlocked, loadCircle, mayMeet } from "./access";
import { publicProfile, requireUserId } from "./identity";
import { withdrawInvitesBetween } from "./invites";
import { newInviteCode, normalizeInviteCode } from "./joinSecret";
import { notify, readNoticesBetween } from "./notifications";
import { leaveIfApart } from "./parties";
import { contactLost } from "./safehand";

// Friends and blocking. There is no way to search all users, on purpose: you
// find someone through their personal friend link or code, or because you are in
// a Notion together.

// Bounds on what loadCircle (convex/access.ts) reads in full.
const MAX_FRIENDS = 1000;
const MAX_BLOCKS = 1000;
const REQUESTS_SHOWN = 100;
/** How many of your Notions are looked through for people you have met. */
const NOTIONS_SEARCHED = 20;

/** How the caller stands with someone. A "sent" request may have been declined. */
export type Relation = "self" | "friends" | "sent" | "received" | "none";

export function relationFrom(row: Doc<"friendships"> | null, viewerId: Id<"users">): Relation {
  if (!row) return "none";
  if (row.state === "accepted") return "friends";
  // Someone who was declined is not told so. Someone who declined can still ask.
  if (row.fromUserId === viewerId) return "sent";
  return row.state === "pending" ? "received" : "none";
}

async function shareNotion(ctx: QueryCtx, a: Id<"users">, b: Id<"users">): Promise<boolean> {
  const mine = ctx.db.query("members").withIndex("by_user", (q) => q.eq("userId", a));
  for await (const row of mine) {
    const theirs = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", row.notionId).eq("userId", b))
      .unique();
    if (theirs) return true;
  }
  return false;
}

async function userByCode(ctx: QueryCtx, code: string): Promise<Doc<"users"> | null> {
  const friendCode = normalizeInviteCode(code);
  if (!friendCode) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_friend_code", (q) => q.eq("friendCode", friendCode))
    .unique();
}

/** Makes them friends, and tells the person who asked. */
async function acceptRow(ctx: MutationCtx, row: Doc<"friendships">, accepterId: Id<"users">) {
  for (const id of [row.fromUserId, row.toUserId]) {
    if ((await loadCircle(ctx, id)).friends.size >= MAX_FRIENDS) {
      throw new ConvexError("One of you has reached the most friends Rally allows.");
    }
  }
  await ctx.db.patch(row._id, { state: "accepted", respondedAt: Date.now() });
  const accepter = await ctx.db.get(accepterId);
  await notify(ctx, {
    userId: row.fromUserId === accepterId ? row.toUserId : row.fromUserId,
    kind: "friend",
    text: `${accepter?.name ?? "Someone"} is now your friend.`,
    link: "/friends",
    fromUserId: accepterId,
  });
}

async function sendRequest(
  ctx: MutationCtx,
  fromUserId: Id<"users">,
  toUserId: Id<"users">,
): Promise<Relation> {
  if (fromUserId === toUserId) throw new ConvexError("That’s you.");
  const existing = await friendshipBetween(ctx, fromUserId, toUserId);

  if (existing) {
    if (existing.state === "accepted") return "friends";
    // Asking twice does nothing, whether they have answered or not.
    if (existing.fromUserId === fromUserId) return "sent";
    // They asked first, even if you said no then. Now you both want it.
    await acceptRow(ctx, existing, fromUserId);
    return "friends";
  }

  await ctx.db.insert("friendships", {
    fromUserId,
    toUserId,
    state: "pending",
    createdAt: Date.now(),
  });
  const sender = await ctx.db.get(fromUserId);
  await notify(ctx, {
    userId: toUserId,
    kind: "friend",
    text: `${sender?.name ?? "Someone"} wants to be friends.`,
    link: "/friends",
    fromUserId,
  });
  return "sent";
}

// ---------------------------------------------------------------------------
// The personal friend link
// ---------------------------------------------------------------------------

/** The caller's own code, or null if they have not made one yet. */
export const myCode = query({
  args: {},
  handler: async (ctx) => {
    const user = await ctx.db.get(await requireUserId(ctx));
    return user?.friendCode ?? null;
  },
});

/** Makes the caller's code. `replace` swaps it, so the old link stops working. */
export const makeCode = mutation({
  args: { replace: v.optional(v.boolean()) },
  handler: async (ctx, { replace }) => {
    const userId = await requireUserId(ctx);
    const user = await ctx.db.get(userId);
    if (user?.friendCode && !replace) return user.friendCode;
    const friendCode = newInviteCode();
    await ctx.db.patch(userId, { friendCode });
    return friendCode;
  },
});

/** Whose link this is. Null for a dead link, or if either of you blocked the other. */
export const byCode = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const userId = await requireUserId(ctx);
    const owner = await userByCode(ctx, code);
    if (!owner || (await isBlocked(ctx, userId, owner._id))) return null;
    const relation: Relation =
      owner._id === userId
        ? "self"
        : relationFrom(await friendshipBetween(ctx, userId, owner._id), userId);
    return { user: publicProfile(owner)!, relation };
  },
});

export const requestByCode = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }): Promise<Relation> => {
    const userId = await requireUserId(ctx);
    const owner = await userByCode(ctx, code);
    if (!owner || (await isBlocked(ctx, userId, owner._id))) {
      throw new ConvexError("That friend link or code doesn’t work any more.");
    }
    return await sendRequest(ctx, userId, owner._id);
  },
});

// ---------------------------------------------------------------------------
// Requests and friends
// ---------------------------------------------------------------------------

/** Ask someone you are in a Notion with, now or in the past, to be friends. */
export const request = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId: toUserId }): Promise<Relation> => {
    const userId = await requireUserId(ctx);
    // Someone who asked you can always be answered, wherever they found you.
    // Otherwise a shared Notion is only a way to people you may meet: a stranger
    // cannot reach someone under 18 through an old one.
    const reachable =
      (await friendshipBetween(ctx, userId, toUserId)) !== null ||
      (mayMeet(await loadCircle(ctx, userId), await ctx.db.get(toUserId)) &&
        (await shareNotion(ctx, userId, toUserId)));
    if (!reachable) {
      throw new ConvexError("You can add people from a Notion you share, or with their friend link.");
    }
    return await sendRequest(ctx, userId, toUserId);
  },
});

async function pendingRequestTo(ctx: MutationCtx, userId: Id<"users">, fromUserId: Id<"users">) {
  const row = await friendshipBetween(ctx, userId, fromUserId);
  if (row?.state !== "pending" || row.toUserId !== userId) {
    throw new ConvexError("There is no friend request from that person.");
  }
  return row;
}

export const accept = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId: fromUserId }) => {
    const userId = await requireUserId(ctx);
    await acceptRow(ctx, await pendingRequestTo(ctx, userId, fromUserId), userId);
  },
});

/** Says no quietly: the other person is not told. */
export const decline = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId: fromUserId }) => {
    const userId = await requireUserId(ctx);
    const row = await pendingRequestTo(ctx, userId, fromUserId);
    await ctx.db.patch(row._id, { state: "declined", respondedAt: Date.now() });
  },
});

export const remove = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId: friendId }) => {
    const userId = await requireUserId(ctx);
    const row = await friendshipBetween(ctx, userId, friendId);
    if (row?.state !== "accepted") return;
    await ctx.db.delete(row._id);
    await leaveIfApart(ctx, userId, friendId);
    await contactLost(ctx, userId, friendId);
  },
});

async function profiles(ctx: QueryCtx, ids: Iterable<Id<"users">>) {
  const users = await Promise.all([...ids].map((id) => ctx.db.get(id)));
  return users.map(publicProfile).filter((user) => user !== null);
}

/** The caller's friends, and the requests waiting on either side. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const circle = await loadCircle(ctx, userId);
    const received = await ctx.db
      .query("friendships")
      .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", userId).eq("state", "pending"))
      .take(REQUESTS_SHOWN);
    // A declined request still reads as waiting, so nobody is told they were
    // turned down.
    const sent = [];
    for (const state of ["pending", "declined"] as const) {
      sent.push(
        ...(await ctx.db
          .query("friendships")
          .withIndex("by_from_user_and_state", (q) => q.eq("fromUserId", userId).eq("state", state))
          .take(REQUESTS_SHOWN)),
      );
    }
    sent.sort((a, b) => b.createdAt - a.createdAt);
    const friends = await profiles(ctx, circle.friends);
    return {
      friends: friends.sort((a, b) => a.name.localeCompare(b.name)),
      received: await profiles(ctx, received.map((row) => row.fromUserId)),
      sent: await profiles(ctx, sent.map((row) => row.toUserId)),
    };
  },
});

/** People from the caller's recent Notions they could ask to be friends. */
export const met = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const circle = await loadCircle(ctx, userId);
    const memberships = await ctx.db
      .query("members")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(NOTIONS_SEARCHED);

    const seen = new Set<Id<"users">>([userId]);
    const people = [];
    for (const { notionId } of memberships) {
      const notion = await ctx.db.get(notionId);
      const others = await ctx.db
        .query("members")
        .withIndex("by_notion", (q) => q.eq("notionId", notionId))
        .collect();
      for (const { userId: otherId } of others) {
        if (seen.has(otherId) || circle.friends.has(otherId)) continue;
        seen.add(otherId);
        const other = await ctx.db.get(otherId);
        if (!mayMeet(circle, other)) continue;
        // Anyone with a request either way is already in `list`.
        const relation = relationFrom(await friendshipBetween(ctx, userId, otherId), userId);
        if (relation !== "none") continue;
        people.push({ user: publicProfile(other)!, notionTitle: notion?.title ?? "a Notion" });
      }
    }
    return people;
  },
});

// ---------------------------------------------------------------------------
// Blocking
// ---------------------------------------------------------------------------

/**
 * Ends any friendship and takes back invites between the two. Neither is shown
 * to the other or put in a plan with them again, and the other is not told.
 * Returns the open Notions they are both still in, because blocking does not
 * throw either of them out: the caller may want to leave.
 */
export const block = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId: blockedId }) => {
    const userId = await requireUserId(ctx);
    if (userId === blockedId) throw new ConvexError("You can’t block yourself.");
    if (!(await ctx.db.get(blockedId))) throw new ConvexError("That person no longer exists.");

    const mine = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", userId))
      .collect();
    if (!mine.some((row) => row.blockedId === blockedId)) {
      if (mine.length >= MAX_BLOCKS) {
        throw new ConvexError("You have blocked the most people Rally allows.");
      }
      await ctx.db.insert("blocks", { blockerId: userId, blockedId, createdAt: Date.now() });
    }

    const friendship = await friendshipBetween(ctx, userId, blockedId);
    if (friendship) await ctx.db.delete(friendship._id);
    await leaveIfApart(ctx, userId, blockedId);
    await withdrawInvitesBetween(ctx, userId, blockedId);
    await readNoticesBetween(ctx, userId, blockedId);
    await contactLost(ctx, userId, blockedId);

    const shared: { notionId: Id<"notions">; title: string }[] = [];
    const memberships = ctx.db.query("members").withIndex("by_user", (q) => q.eq("userId", userId));
    for await (const { notionId } of memberships) {
      const theirs = await ctx.db
        .query("members")
        .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", blockedId))
        .unique();
      if (!theirs) continue;
      const notion = await ctx.db.get(notionId);
      if (notion && notion.state !== "closed") shared.push({ notionId, title: notion.title });
    }
    return shared;
  },
});

/** Undoes the caller's own block. It does not make you friends again. */
export const unblock = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId: blockedId }) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", userId).eq("blockedId", blockedId))
      .unique();
    if (row) await ctx.db.delete(row._id);
  },
});

/** Only the people the caller blocked. Nobody can find out who blocked them. */
export const listBlocked = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", userId))
      .collect();
    return await profiles(ctx, rows.map((row) => row.blockedId));
  },
});
