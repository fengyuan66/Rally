import { ConvexError, v } from "convex/values";
import { mutation, query, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { friendshipBetween, loadCircle, mayMeet, memberIds } from "./access";
import { relationFrom } from "./friends";
import { partyOf } from "./hands";
import { publicProfile, requireMember } from "./identity";
import { inviteToParty } from "./parties";
import { PARTY_MAX } from "../lib/lobby";

// Afterwards: what a closed Notion is good for. The people who were in it can add
// each other as friends (convex/friends.ts does the asking) and go back into the
// Lobby together as a party. This is how strangers become friends.
//
// Only for people who were in the plan, and only once it has happened: a plan that
// fell through brought nobody together.

/** Closed because it is over, not because too few people said yes. */
function hasHappened(notion: Doc<"notions"> | null): boolean {
  return notion?.state === "closed" && notion.planState !== "fell_through";
}

/** Everyone in the plan who never checked in. The people they were with may know better. */
async function missing(ctx: QueryCtx, notionId: Id<"notions">, viewerId: Id<"users">) {
  const checkIns = await ctx.db
    .query("checkIns")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  const ids = new Set(checkIns.filter((c) => c.state === "no_show").map((c) => c.userId));
  const reviews = await ctx.db
    .query("reviews")
    .withIndex("by_notion_and_reviewer", (q) =>
      q.eq("notionId", notionId).eq("reviewerId", viewerId),
    )
    .collect();
  // The viewer's own word counts for more. Nobody else's review is used or shown.
  for (const review of reviews) {
    if (review.showedUp) ids.delete(review.subjectId);
    else ids.add(review.subjectId);
  }
  return ids;
}

/** Who from this plan is in the viewer's party, or has been asked to be. */
async function partyStanding(ctx: QueryCtx, viewerId: Id<"users">) {
  const party = await partyOf(ctx, viewerId);
  const standing = new Map<Id<"users">, "in" | "asked">();
  if (!party) return standing;
  const rows = await ctx.db
    .query("partyMembers")
    .withIndex("by_party_and_user", (q) => q.eq("partyId", party._id))
    .collect();
  for (const row of rows) {
    if (row.state === "in") standing.set(row.userId, "in");
    // Someone who said no still reads as asked, as with friend requests.
    else if (row.state !== "left") standing.set(row.userId, "asked");
  }
  return standing;
}

/**
 * The people the caller can keep in touch with after this plan, or null if it is
 * still going or never happened. Someone they may not meet (convex/access.ts) is
 * simply not in the list, and nothing says that anyone is missing from it.
 */
export const group = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireMember(ctx, notionId);
    if (!hasHappened(await ctx.db.get(notionId))) return null;

    const circle = await loadCircle(ctx, userId);
    const absent = await missing(ctx, notionId, userId);
    const party = await partyStanding(ctx, userId);
    const people = [];
    for (const otherId of await memberIds(ctx, notionId)) {
      const other = await ctx.db.get(otherId);
      if (!other || otherId === userId || other.isRobot || !mayMeet(circle, other)) continue;
      people.push({
        user: publicProfile(other)!,
        relation: relationFrom(await friendshipBetween(ctx, userId, otherId), userId),
        // False only softens the screen: they can still be added and asked along.
        cameAlong: !absent.has(otherId),
        party: party.get(otherId) ?? null,
      });
    }
    return {
      iCameAlong: !absent.has(userId),
      people: people.sort((a, b) => a.user.name.localeCompare(b.user.name)),
    };
  },
});

/**
 * Asks people from this plan into the caller's party in the Lobby, friends or not.
 * Each of them still says yes or no, and convex/parties.ts holds the rules.
 */
export const goBack = mutation({
  args: { notionId: v.id("notions"), userIds: v.array(v.id("users")) },
  handler: async (ctx, { notionId, userIds }) => {
    const fromUserId = await requireMember(ctx, notionId);
    if (!hasHappened(await ctx.db.get(notionId))) {
      throw new ConvexError("You can go back as a party once this plan is over.");
    }
    if (userIds.length > PARTY_MAX) {
      throw new ConvexError(`A party is at most ${PARTY_MAX} people.`);
    }
    const inPlan = new Set(await memberIds(ctx, notionId));
    if (!userIds.every((id) => inPlan.has(id))) {
      throw new ConvexError("You can only ask people who were in this plan.");
    }
    return await inviteToParty(ctx, { fromUserId, toUserIds: userIds, fromNotionId: notionId });
  },
});
