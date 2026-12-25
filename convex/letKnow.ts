import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { Doc } from "./_generated/dataModel";
import { areFriends, isBlocked, loadCircle } from "./access";
import { publicProfile, requireMember, requireUserId } from "./identity";
import { hasEnded } from "./membership";
import { notify } from "./notifications";

// "Let a friend know you're there": one tap sends a friend one automatic message
// with the plan attached. It is not an invite, not the ordinary share link, and not
// Supervision mode. The friend sees a copy of the plan's basics and nothing else
// from the room: not who is in it, the chat, the invite link or the trip steps.

/** A second tap this soon is the same tap. */
const SAME_TAP_MS = 60 * 1000;

/** The parts of a Notion someone outside it may be shown. */
export function basicsOf(notion: Doc<"notions">) {
  return {
    title: notion.title,
    placeName: notion.placeName,
    placeAddress: notion.placeAddress,
    lat: notion.lat,
    lng: notion.lng,
    startsAt: notion.startsAt,
    endsAt: notion.endsAt,
  };
}

/** Harry's automatic message. */
export function letKnowText(name: string, planTitle: string): string {
  return `${name} would like to let you know that they plan to go to “${planTitle}”.`;
}

/** The caller's friends, when each was last told about this plan, and the message. */
export const options = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireMember(ctx, notionId);
    const { user, friends } = await loadCircle(ctx, userId);
    const notion = await ctx.db.get(notionId);
    if (!notion) return null;
    const rows = await Promise.all(
      [...friends].map(async (friendId) => {
        const last = await ctx.db
          .query("letKnows")
          .withIndex("by_notion_and_from_user_and_to_user", (q) =>
            q.eq("notionId", notionId).eq("fromUserId", userId).eq("toUserId", friendId),
          )
          .order("desc")
          .first();
        const profile = publicProfile(await ctx.db.get(friendId));
        return profile && { user: profile, lastSentAt: last?.createdAt ?? null };
      }),
    );
    return {
      text: letKnowText(user.name ?? "Someone", notion.title),
      plan: basicsOf(notion),
      friends: rows
        .filter((row) => row !== null)
        .sort((a, b) => a.user.name.localeCompare(b.user.name)),
    };
  },
});

export const send = mutation({
  args: { notionId: v.id("notions"), toUserId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { notionId, toUserId }) => {
    const fromUserId = await requireMember(ctx, notionId);
    const notion = await ctx.db.get(notionId);
    if (!notion || notion.state === "closed" || hasEnded(notion)) {
      throw new ConvexError("This plan is already over.");
    }
    if (!(await areFriends(ctx, fromUserId, toUserId)) || (await isBlocked(ctx, fromUserId, toUserId))) {
      throw new ConvexError("You can only let a friend know.");
    }
    const last = await ctx.db
      .query("letKnows")
      .withIndex("by_notion_and_from_user_and_to_user", (q) =>
        q.eq("notionId", notionId).eq("fromUserId", fromUserId).eq("toUserId", toUserId),
      )
      .order("desc")
      .first();
    if (last && last.createdAt > Date.now() - SAME_TAP_MS) return null;

    const sender = await ctx.db.get(fromUserId);
    const text = letKnowText(sender?.name ?? "Someone", notion.title);
    const letKnowId = await ctx.db.insert("letKnows", {
      notionId,
      fromUserId,
      toUserId,
      text,
      plan: basicsOf(notion),
      createdAt: Date.now(),
    });
    await notify(ctx, {
      userId: toUserId,
      kind: "let_know",
      text,
      link: `/let-know/${letKnowId}`,
      fromUserId,
    });
    return null;
  },
});

/** One message, for the friend it was sent to or the person who sent it. */
export const get = query({
  // A string, because it comes from the address bar.
  args: { letKnowId: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const letKnowId = ctx.db.normalizeId("letKnows", args.letKnowId);
    const row = letKnowId && (await ctx.db.get(letKnowId));
    if (!row) return null;
    if (row.fromUserId !== userId) {
      if (row.toUserId !== userId) return null;
      if (!(await areFriends(ctx, row.fromUserId, userId))) return null;
      if (await isBlocked(ctx, row.fromUserId, userId)) return null;
    }
    return {
      from: publicProfile(await ctx.db.get(row.fromUserId)),
      text: row.text,
      plan: row.plan,
      sentAt: row.createdAt,
    };
  },
});
