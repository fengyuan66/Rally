import { ConvexError, v } from "convex/values";
import { internalMutation, MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { memberIds } from "./access";
import { putBackUp } from "./hands";
import { withdrawInvites } from "./invites";
import { confirmIfEnough } from "./membership";
import { notify } from "./notifications";
import { MIN_YESES_MIN } from "../lib/notionJoin";

// A minimum number of yeses, and a time to answer by. A plan that has enough
// people is confirmed at once (`confirmIfEnough` in convex/membership.ts). One
// that does not have them in time falls through, and everyone goes back to the
// Lobby instead of to a half-empty meetup.
//
// `minYeses` counts everyone in, the owner included.

/**
 * Gives a plan its minimum and starts the clock. Used when a person makes a plan
 * and by robots (J6), which choose a minimum to suit the activity. The caller
 * must have checked that the plan is theirs to change.
 */
export async function setMinimum(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  { minYeses, answerBy }: { minYeses: number; answerBy: number },
) {
  const notion = await ctx.db.get(notionId);
  if (!notion || notion.state === "closed") throw new ConvexError("This Notion is closed.");
  if (!Number.isInteger(minYeses) || minYeses < MIN_YESES_MIN) {
    throw new ConvexError(`A plan needs at least ${MIN_YESES_MIN} people, you included.`);
  }
  if (notion.memberCap !== undefined && minYeses > notion.memberCap) {
    throw new ConvexError("The minimum can’t be more than the most people you allow.");
  }
  if (!Number.isFinite(answerBy) || answerBy <= Date.now()) {
    throw new ConvexError("The time to answer by has already passed.");
  }
  if (notion.startsAt !== undefined && answerBy > notion.startsAt) {
    throw new ConvexError("People need to answer before the plan starts.");
  }
  await ctx.db.patch(notionId, { minYeses, answerBy, planState: "gathering" });
  await ctx.scheduler.runAt(answerBy, internal.planMinimum.settle, { notionId });
  await confirmIfEnough(ctx, notionId);
}

/** Runs at `answerBy`. Running it again, or early, does nothing. */
export const settle = internalMutation({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const notion = await ctx.db.get(notionId);
    if (!notion || notion.planState !== "gathering" || notion.state === "closed") return;
    if (notion.answerBy !== undefined && notion.answerBy > Date.now()) return;
    if (await confirmIfEnough(ctx, notionId)) return;
    await fallThrough(ctx, notion);
  },
});

/**
 * The owner ends a plan that was never on, or has not started. It is not "over":
 * there is nothing to review and nobody missed it, just as when it falls through.
 */
export async function callOff(ctx: MutationCtx, notion: Doc<"notions">, ownerId: Id<"users">) {
  await fallThrough(ctx, notion, ownerId);
}

async function fallThrough(ctx: MutationCtx, notion: Doc<"notions">, calledOffBy?: Id<"users">) {
  const inPlan = await memberIds(ctx, notion._id);
  const unanswered = await ctx.db
    .query("notionInvites")
    .withIndex("by_notion_and_state", (q) => q.eq("notionId", notion._id).eq("state", "pending"))
    .collect();

  await ctx.db.patch(notion._id, {
    planState: "fell_through",
    state: "closed",
    calledOff: calledOffBy !== undefined,
  });
  await withdrawInvites(ctx, notion._id);

  // Nobody was expected in the end, so nobody can be a no-show.
  const checkIns = await ctx.db
    .query("checkIns")
    .withIndex("by_notion", (q) => q.eq("notionId", notion._id))
    .collect();
  for (const row of checkIns) if (row.state === "pending") await ctx.db.delete(row._id);

  const back = await putBackUp(ctx, notion._id, inPlan);
  const why = calledOffBy
    ? `${(await ctx.db.get(calledOffBy))?.name ?? "Its owner"} called off “${notion.title}”.`
    : `“${notion.title}” isn’t happening: it got ${inPlan.length} of the ${notion.minYeses} people it needed.`;
  for (const userId of inPlan) {
    if (userId === calledOffBy) continue;
    const handIsUp = back.has(userId);
    await notify(ctx, {
      userId,
      kind: "plan",
      text: `${why}${handIsUp ? " Your hand is back up in the Lobby." : ""}`,
      link: handIsUp ? "/lobby" : `/notion/${notion._id}`,
    });
  }
  // Nobody ever said yes to a robot's idea: it goes away without a fuss.
  if (notion.awaitingOwner) return;
  // Their invite has just gone from the inbox, so say why.
  for (const invite of unanswered) {
    await notify(ctx, {
      userId: invite.toUserId,
      kind: "plan",
      text: `“${notion.title}” isn’t happening after all, so you don’t need to answer.`,
      fromUserId: invite.fromUserId,
    });
  }
}
