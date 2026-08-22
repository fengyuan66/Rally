import { getAuthUserId } from "@convex-dev/auth/server";
import { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";

// The single place the app learns who is calling. Nothing takes a `userId`
// argument any more (plan.md M3): before this, any client could pass someone
// else's id and act as them.

export async function requireUserId(
  ctx: QueryCtx | MutationCtx | ActionCtx,
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not signed in");
  return userId;
}

/** For queries that render differently when signed in but still work signed out. */
export async function optionalUserId(
  ctx: QueryCtx | MutationCtx | ActionCtx,
): Promise<Id<"users"> | null> {
  return await getAuthUserId(ctx);
}

export async function requireUser(ctx: QueryCtx | MutationCtx): Promise<Doc<"users">> {
  const user = await ctx.db.get(await requireUserId(ctx));
  if (!user) throw new Error("Signed-in user no longer exists");
  return user;
}

/**
 * Group tools (chat, votes, schedule, split, gear, trip) belong to the people
 * in the room. Returns the caller's id so handlers can attribute the write.
 */
export async function requireMember(
  ctx: QueryCtx | MutationCtx,
  notionId: Id<"notions">,
): Promise<Id<"users">> {
  const userId = await requireUserId(ctx);
  const membership = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
    .unique();
  if (!membership) throw new Error("You are not a member of this Notion");
  return userId;
}

export async function requireOwner(
  ctx: QueryCtx | MutationCtx,
  notionId: Id<"notions">,
): Promise<Id<"users">> {
  const userId = await requireUserId(ctx);
  const notion = await ctx.db.get(notionId);
  if (!notion) throw new Error("Notion not found");
  if (notion.createdBy !== userId) throw new Error("Only the owner can do that");
  return userId;
}

/** What one user is allowed to see of another. Never the email or phone. */
export type PublicProfile = {
  _id: Id<"users">;
  name: string;
  blurb: string;
  avatarSeed: string;
  idVerified: boolean;
};

export function publicProfile(user: Doc<"users"> | null): PublicProfile | null {
  if (!user) return null;
  return {
    _id: user._id,
    name: user.name ?? "someone",
    blurb: user.blurb ?? "",
    avatarSeed: user.avatarSeed ?? "",
    idVerified: user.idVerified === true,
  };
}
