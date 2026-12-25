import { ConvexError } from "convex/values";
import { MutationCtx, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { assertMayJoin } from "./access";
import { ensureCheckIn } from "./checkins";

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
  if (notion.memberCap !== undefined) {
    const count = await memberCount(ctx, notion._id);
    if (count >= notion.memberCap) throw new ConvexError("This Notion is full");
  }

  const memberId = await ctx.db.insert("members", {
    notionId: notion._id,
    userId,
    role: "member",
    joinedAt: Date.now(),
  });
  // The check-in starts here, at join time, and stays pending until the user
  // opts into a single location read at the place (plan.md section 5).
  await ensureCheckIn(ctx, notion._id, userId);

  // Someone invited may come in by another door. That is a yes too.
  const invite = await ctx.db
    .query("notionInvites")
    .withIndex("by_notion_and_to_user", (q) => q.eq("notionId", notion._id).eq("toUserId", userId))
    .unique();
  if (invite && invite.state !== "accepted") {
    await ctx.db.patch(invite._id, { state: "accepted", respondedAt: Date.now() });
  }
  return memberId;
}
