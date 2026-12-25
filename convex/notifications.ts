import { mutation, MutationCtx, query } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { isBlocked, loadCircle } from "./access";
import { publicProfile, requireUserId } from "./identity";

// The inbox. Invites are answered through convex/invites.ts; this file holds the
// notices around them, and the one function that sends any of it.

const INBOX_LIMIT = 50;
const UNREAD_LIMIT = 100;

export type NotificationKind = Doc<"notifications">["kind"];

/**
 * Tell someone something. Every feature calls this and nothing else writes to
 * `notifications`, so phone and browser alerts (J5) can be added right here.
 *
 * `link` is a path inside Rally. Pass `fromUserId` whenever it is about a person:
 * nothing is sent if either of the two blocked the other, and null comes back.
 */
export async function notify(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    kind: NotificationKind;
    text: string;
    link?: string;
    fromUserId?: Id<"users">;
  },
): Promise<Id<"notifications"> | null> {
  if (args.link !== undefined && !/^\/(?!\/)/.test(args.link)) {
    throw new Error("A notification link must be a path inside Rally");
  }
  if (args.fromUserId && (await isBlocked(ctx, args.userId, args.fromUserId))) return null;
  return await ctx.db.insert("notifications", { ...args, read: false, createdAt: Date.now() });
}

/** After a block, unread notices about each other stop counting. `list` hides them. */
export async function readNoticesBetween(ctx: MutationCtx, a: Id<"users">, b: Id<"users">) {
  for (const [userId, fromUserId] of [[a, b], [b, a]]) {
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_user_and_read", (q) => q.eq("userId", userId).eq("read", false))
      .collect();
    for (const row of unread) {
      if (row.fromUserId === fromUserId) await ctx.db.patch(row._id, { read: true });
    }
  }
}

/** The caller's notices, newest first. Invites are left to `invites.mine`. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const { blocked } = await loadCircle(ctx, userId);
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(INBOX_LIMIT);
    return await Promise.all(
      rows
        .filter((row) => row.kind !== "invite" && !(row.fromUserId && blocked.has(row.fromUserId)))
        .map(async (row) => ({
          _id: row._id,
          kind: row.kind,
          text: row.text,
          link: row.link ?? null,
          read: row.read,
          createdAt: row.createdAt,
          from: row.fromUserId ? publicProfile(await ctx.db.get(row.fromUserId)) : null,
        })),
    );
  },
});

/** How many things in the inbox are new: unread notices plus unanswered invites. */
export const unreadCount = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const [notices, invites] = await Promise.all([
      ctx.db
        .query("notifications")
        .withIndex("by_user_and_read", (q) => q.eq("userId", userId).eq("read", false))
        .take(UNREAD_LIMIT),
      ctx.db
        .query("notionInvites")
        .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", userId).eq("state", "pending"))
        .take(UNREAD_LIMIT),
    ]);
    return notices.filter((row) => row.kind !== "invite").length + invites.length;
  },
});

/** Opening the inbox reads it. Invites stay until they are answered. */
export const markAllRead = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_user_and_read", (q) => q.eq("userId", userId).eq("read", false))
      .take(500);
    for (const row of unread) await ctx.db.patch(row._id, { read: true });
  },
});
