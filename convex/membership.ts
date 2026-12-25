import { ConvexError } from "convex/values";
import { MutationCtx, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { assertMayJoin } from "./access";
import { ensureCheckIn } from "./checkins";
import { lowerForPlan } from "./hands";
import { notify } from "./notifications";

// How a person gets into a Notion. Apart from the owner at creation, every new
// `members` row is written by `addMember`, whichever door it came through.

export async function memberCount(
  ctx: QueryCtx | MutationCtx,
  notionId: Id<"notions">,
): Promise<number> {
  const rows = await ctx.db
    .query("members")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  return rows.length;
}

export function hasEnded(notion: Doc<"notions">): boolean {
  return notion.endsAt !== undefined && notion.endsAt < Date.now();
}

/** The activity is over once `endsAt` passes: turn a late joiner away. */
export function assertNotEnded(notion: Doc<"notions">) {
  if (hasEnded(notion)) throw new ConvexError("This activity has already ended");
}

/**
 * The one place a `members` row is written after creation. Enforces the rules
 * every door shares: a closed, ended or full Notion takes nobody, and nobody is
 * put with someone they may not meet (convex/access.ts). Returns the existing
 * membership unchanged on a rejoin, so a second click on an invite link is never
 * an error.
 *
 * A lobby robot's plan starts with nobody in it (`awaitingOwner`). Only someone
 * it invited can be the first in, and they become its owner. Two first yeses at
 * once are run one after the other by Convex, so only one of them can be first.
 */
export async function addMember(
  ctx: MutationCtx,
  notion: Doc<"notions">,
  userId: Id<"users">,
): Promise<Id<"members">> {
  const existing = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notion._id).eq("userId", userId))
    .unique();
  if (existing) {
    // A rejoin still needs the check-in row (members added before the
    // check-in system shipped).
    await ensureCheckIn(ctx, notion._id, userId);
    return existing._id;
  }

  if (notion.state === "closed") throw new ConvexError("This Notion is closed");
  assertNotEnded(notion);
  await assertMayJoin(ctx, userId, notion._id);
  const count = await memberCount(ctx, notion._id);
  if (notion.memberCap !== undefined && count >= notion.memberCap) {
    throw new ConvexError("This Notion is full");
  }
  const invite = await ctx.db
    .query("notionInvites")
    .withIndex("by_notion_and_to_user", (q) => q.eq("notionId", notion._id).eq("toUserId", userId))
    .unique();
  const isFirstYes = notion.awaitingOwner === true && count === 0;
  if (isFirstYes && invite?.state !== "pending") {
    throw new ConvexError("This plan is only open to the people it was made for.");
  }

  const memberId = await ctx.db.insert("members", {
    notionId: notion._id,
    userId,
    role: isFirstYes ? "owner" : "member",
    joinedAt: Date.now(),
  });
  if (isFirstYes) {
    await ctx.db.patch(notion._id, { createdBy: userId, awaitingOwner: undefined });
    await notify(ctx, {
      userId,
      kind: "plan",
      text: `You’re the first in, so “${notion.title}” is yours to run. You can change it or invite more people.`,
      link: `/notion/${notion._id}`,
    });
  }
  // The check-in starts here, at join time, and stays pending until the user
  // opts into a single location read at the place (plan.md section 5).
  await ensureCheckIn(ctx, notion._id, userId);

  // Someone invited may come in by another door. That is a yes too.
  if (invite && invite.state !== "accepted") {
    await ctx.db.patch(invite._id, { state: "accepted", respondedAt: Date.now() });
  }

  // They have a plan now, so their hand comes down. Whoever made the plan keeps
  // theirs up until the first person says yes: until then they are still waiting.
  await lowerForPlan(ctx, userId, notion._id);
  if (count === 1) await lowerForPlan(ctx, notion.createdBy, notion._id);
  await confirmIfEnough(ctx, notion._id);
  return memberId;
}

/**
 * Confirms a plan once it has its minimum number of yeses, and tells everyone in
 * it. Returns whether it has them. See convex/planMinimum.ts.
 */
export async function confirmIfEnough(
  ctx: MutationCtx,
  notionId: Id<"notions">,
): Promise<boolean> {
  const notion = await ctx.db.get(notionId);
  if (notion?.planState !== "gathering" || notion.minYeses === undefined) return false;
  const members = await ctx.db
    .query("members")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  if (members.length < notion.minYeses) return false;
  await ctx.db.patch(notionId, { planState: "confirmed" });
  for (const { userId } of members) {
    await notify(ctx, {
      userId,
      kind: "plan",
      text: `“${notion.title}” is on: ${members.length} people are in.`,
      link: `/notion/${notionId}`,
    });
  }
  return true;
}
