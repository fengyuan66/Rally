import { ConvexError, v } from "convex/values";
import { mutation, MutationCtx, query, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { hasStrangers, joinRefusal, loadCircle, mayInvite, memberIds } from "./access";
import { publicProfile, requireMember, requireUserId } from "./identity";
import { addMember, hasEnded } from "./membership";
import { notify } from "./notifications";

// Invites sent inside Rally. Being invited is not being in: an invite is a
// `notionInvites` row, and only the invited person's yes makes them a member.

export const INVITE_REASON_MAX_LENGTH = 300;
const MAX_INVITED_AT_ONCE = 100;
const PENDING_SHOWN = 50;

/** "sent", or why nothing was. Only "not_allowed" covers blocks and age. */
export type InviteOutcome = "sent" | "already_in" | "already_invited" | "not_allowed";

export const outcomeValidator = v.union(
  v.literal("sent"),
  v.literal("already_in"),
  v.literal("already_invited"),
  v.literal("not_allowed"),
);

/**
 * Invite one person to a Notion. People, helper robots and lobby robots all go
 * through here. It never throws for an invite that cannot be sent, so a robot can
 * work down a list; look at the outcome instead.
 *
 * It does not check that the sender may invite people to this Notion: the caller
 * must have done that (`requireMember` for a person or their helper).
 */
export async function sendInvite(
  ctx: MutationCtx,
  args: {
    notionId: Id<"notions">;
    fromUserId: Id<"users">;
    toUserId: Id<"users">;
    sentBy: Doc<"notionInvites">["sentBy"];
    reason?: string;
    sponsored?: boolean;
  },
): Promise<InviteOutcome> {
  const notion = await ctx.db.get(args.notionId);
  if (!notion || notion.state === "closed" || hasEnded(notion)) return "not_allowed";

  const membership = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) =>
      q.eq("notionId", args.notionId).eq("userId", args.toUserId),
    )
    .unique();
  if (membership) return "already_in";

  // Whatever became of the first invite, there is never a second.
  const earlier = await ctx.db
    .query("notionInvites")
    .withIndex("by_notion_and_to_user", (q) =>
      q.eq("notionId", args.notionId).eq("toUserId", args.toUserId),
    )
    .unique();
  if (earlier) return "already_invited";

  if (!(await mayInvite(ctx, args))) return "not_allowed";

  await ctx.db.insert("notionInvites", {
    notionId: args.notionId,
    toUserId: args.toUserId,
    fromUserId: args.fromUserId,
    sentBy: args.sentBy,
    reason: args.reason?.trim().slice(0, INVITE_REASON_MAX_LENGTH) || undefined,
    sponsored: args.sponsored === true,
    state: "pending",
    createdAt: Date.now(),
  });
  const sender = await ctx.db.get(args.fromUserId);
  await notify(ctx, {
    userId: args.toUserId,
    kind: "invite",
    text: `${sender?.name ?? "Someone"} invited you to “${notion.title}”.`,
    link: "/inbox",
    fromUserId: args.fromUserId,
  });
  return "sent";
}

/**
 * Takes back every unanswered invite to a Notion, once it closes or falls through.
 * With `sentBy`, only the ones sent that way.
 */
export async function withdrawInvites(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  sentBy?: Doc<"notionInvites">["sentBy"],
) {
  const pending = await ctx.db
    .query("notionInvites")
    .withIndex("by_notion_and_state", (q) => q.eq("notionId", notionId).eq("state", "pending"))
    .collect();
  for (const invite of pending) {
    if (!sentBy || invite.sentBy === sentBy) await ctx.db.patch(invite._id, { state: "withdrawn" });
  }
}

/** Everyone in a robot's plan or asked to it, for telling whether they all know each other. */
export async function robotsGuests(ctx: QueryCtx, notionId: Id<"notions">): Promise<Id<"users">[]> {
  const asked = await ctx.db
    .query("notionInvites")
    .withIndex("by_notion_and_state", (q) => q.eq("notionId", notionId).eq("state", "pending"))
    .take(100);
  return [...(await memberIds(ctx, notionId)), ...asked.map((invite) => invite.toUserId)];
}

/** Takes back unanswered invites between two people, once one blocks the other. */
export async function withdrawInvitesBetween(ctx: MutationCtx, a: Id<"users">, b: Id<"users">) {
  for (const [toUserId, fromUserId] of [[a, b], [b, a]]) {
    const pending = await ctx.db
      .query("notionInvites")
      .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", toUserId).eq("state", "pending"))
      .collect();
    for (const invite of pending) {
      if (invite.fromUserId === fromUserId) await ctx.db.patch(invite._id, { state: "withdrawn" });
    }
  }
}

/** Invite people by hand. Anyone in a Notion may, as with its invite link. */
export const send = mutation({
  args: {
    notionId: v.id("notions"),
    toUserIds: v.array(v.id("users")),
    reason: v.optional(v.string()),
  },
  returns: v.array(v.object({ userId: v.id("users"), outcome: outcomeValidator })),
  handler: async (ctx, { notionId, toUserIds, reason }) => {
    const fromUserId = await requireMember(ctx, notionId);
    const unique = [...new Set(toUserIds)];
    if (unique.length > MAX_INVITED_AT_ONCE) {
      throw new ConvexError(`Invite at most ${MAX_INVITED_AT_ONCE} people at a time.`);
    }
    const results: { userId: Id<"users">; outcome: InviteOutcome }[] = [];
    for (const toUserId of unique) {
      const outcome = await sendInvite(ctx, {
        notionId,
        fromUserId,
        toUserId,
        sentBy: "person",
        reason,
      });
      results.push({ userId: toUserId, outcome });
    }
    return results;
  },
});

/** Yes puts the caller in the room and returns its id. No returns null. */
export const respond = mutation({
  args: { inviteId: v.id("notionInvites"), yes: v.boolean() },
  returns: v.union(v.id("notions"), v.null()),
  handler: async (ctx, { inviteId, yes }) => {
    const userId = await requireUserId(ctx);
    const invite = await ctx.db.get(inviteId);
    if (!invite || invite.toUserId !== userId || invite.state === "withdrawn") {
      throw new ConvexError("This invite is no longer open.");
    }
    if (invite.state !== "pending") {
      // A double tap on the same answer is fine.
      if ((invite.state === "accepted") === yes) return yes ? invite.notionId : null;
      throw new ConvexError("You have already answered this invite.");
    }

    if (!yes) {
      await ctx.db.patch(inviteId, { state: "declined", respondedAt: Date.now() });
      return null;
    }

    const notion = await ctx.db.get(invite.notionId);
    if (!notion) throw new ConvexError("This invite is no longer open.");
    // Marks the invite accepted too. Throws, leaving it open, if they may not join.
    await addMember(ctx, notion, userId);
    const joiner = await ctx.db.get(userId);
    // A robot has no inbox. Its plan belongs to whoever said yes first.
    const tell =
      invite.sentBy === "robot" ? (await ctx.db.get(notion._id))!.createdBy : invite.fromUserId;
    if (tell !== userId) {
      await notify(ctx, {
        userId: tell,
        kind: "plan",
        text: `${joiner?.name ?? "Someone"} said yes to “${notion.title}”.`,
        link: `/notion/${notion._id}`,
        fromUserId: userId,
      });
    }
    return notion._id;
  },
});

/** The caller's unanswered invites, newest first, with what they need to decide. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const circle = await loadCircle(ctx, userId);
    const pending = await ctx.db
      .query("notionInvites")
      .withIndex("by_to_user_and_state", (q) => q.eq("toUserId", userId).eq("state", "pending"))
      .order("desc")
      .take(PENDING_SHOWN);

    return await Promise.all(
      pending.map(async (invite) => {
        const notion = await ctx.db.get(invite.notionId);
        const sender = await ctx.db.get(invite.fromUserId);
        const group = await memberIds(ctx, invite.notionId);
        const refusal = await joinRefusal(ctx, circle, invite.notionId);
        const people = refusal ? [] : await Promise.all(group.map((id) => ctx.db.get(id)));
        const over = !notion || notion.state === "closed" || hasEnded(notion);
        return {
          _id: invite._id,
          createdAt: invite.createdAt,
          sentBy: invite.sentBy,
          reason: invite.reason ?? null,
          sponsored: invite.sponsored,
          from: publicProfile(sender),
          // A stranger, or a helper on a stranger's behalf, or a robot whose guests
          // are not all friends of the caller. The note recommends a public place.
          // It never blocks a yes.
          safetyNote: hasStrangers(
            circle,
            invite.sentBy === "robot"
              ? await robotsGuests(ctx, invite.notionId)
              : [invite.fromUserId],
          ),
          // Why a yes would not work right now, or null.
          refusal: over
            ? "This plan is already over."
            : (refusal ??
              (notion.memberCap !== undefined && group.length >= notion.memberCap
                ? "This plan is full."
                : null)),
          notion: notion && {
            _id: notion._id,
            title: notion.title,
            blurb: notion.blurb,
            mood: notion.mood,
            placeName: notion.placeName,
            placeAddress: notion.placeAddress ?? null,
            startsAt: notion.startsAt ?? null,
            houseRules: notion.houseRules ?? null,
            // How many people it needs, and by when. Null when it has no minimum.
            minimum:
              notion.minYeses !== undefined && notion.answerBy !== undefined
                ? { people: notion.minYeses, answerBy: notion.answerBy }
                : null,
          },
          memberCount: group.length,
          memberNames: people.map((person) => publicProfile(person)?.name ?? "someone"),
        };
      }),
    );
  },
});

/** The caller's friends, and where each stands with this Notion. For the invite list. */
export const friendsFor = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireMember(ctx, notionId);
    const circle = await loadCircle(ctx, userId);
    const group = new Set(await memberIds(ctx, notionId));
    const rows = await Promise.all(
      [...circle.friends].map(async (friendId) => {
        const profile = publicProfile(await ctx.db.get(friendId));
        if (!profile) return null;
        const invite = await ctx.db
          .query("notionInvites")
          .withIndex("by_notion_and_to_user", (q) =>
            q.eq("notionId", notionId).eq("toUserId", friendId),
          )
          .unique();
        return {
          user: profile,
          standing: group.has(friendId) ? ("in" as const) : (invite?.state ?? null),
        };
      }),
    );
    return rows
      .filter((row) => row !== null)
      .sort((a, b) => a.user.name.localeCompare(b.user.name));
  },
});
