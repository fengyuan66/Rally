import { ConvexError, v } from "convex/values";
import { mutation, MutationCtx, query, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { joinRefusal, loadCircle } from "./access";
import { requireUserId } from "./identity";
import { draftStop, insertNotion, notionContentFields } from "./notions";
import { MAX_DRAFT_STOPS, PLACE_TO_BE_DECIDED } from "../lib/notionJoin";

// "Copy it", the third answer to an invite: your own version of a plan, to change
// and launch with your own settings.
//
// A copy takes the plan and nothing about the people or the room. Only what is
// named here is copied, so a new table or field stays out unless someone adds it.

const NOT_OPEN = "This invite is no longer open.";
const PINS_COPIED = 200;
const ROUTES_COPIED = 100;

/**
 * Could anyone walk in and see the whole plan? Its stops, pins and routes are then
 * no secret, so they come along. Otherwise they are for the people in the plan: an
 * invite does not show them, so a copy must not either.
 */
function isOpenDoor(notion: Doc<"notions">): boolean {
  return notion.type !== "private" && notion.requiresApproval !== true;
}

/** The invite, if it is the caller's to answer and they may see the plan. */
async function invited(ctx: QueryCtx | MutationCtx, inviteId: Id<"notionInvites">) {
  const userId = await requireUserId(ctx);
  const invite = await ctx.db.get(inviteId);
  const notion =
    invite?.toUserId === userId && invite.state === "pending"
      ? await ctx.db.get(invite.notionId)
      : null;
  if (!invite || !notion) return { refusal: NOT_OPEN };
  // A full plan or one that is over can still be copied. That is when it helps most.
  const refusal = await joinRefusal(ctx, await loadCircle(ctx, userId), notion._id);
  return refusal ? { refusal } : { refusal: null, userId, notion };
}

/** What the create form starts from. Nothing is made until `launch`. */
export const draft = query({
  args: { inviteId: v.id("notionInvites") },
  returns: v.union(
    v.object({ refusal: v.string() }),
    v.object({
      refusal: v.null(),
      title: v.string(),
      blurb: v.string(),
      mood: v.string(),
      /** Null when the original had no place yet, only its maker's part of town. */
      place: v.union(
        v.object({
          placeId: v.union(v.id("places"), v.null()),
          name: v.string(),
          address: v.optional(v.string()),
          lat: v.number(),
          lng: v.number(),
        }),
        v.null(),
      ),
      /** May have passed already: the form then starts without a time. */
      startsAt: v.union(v.number(), v.null()),
      stops: v.array(draftStop),
      /** How many pins and routes `launch` can bring along. */
      mapItems: v.number(),
      /** The stops and the map stay with the people in the plan. */
      detailsStay: v.boolean(),
    }),
  ),
  handler: async (ctx, { inviteId }) => {
    const found = await invited(ctx, inviteId);
    if (found.refusal !== null) return { refusal: found.refusal };
    const { notion } = found;
    const open = isOpenDoor(notion);
    const items = open
      ? await ctx.db
          .query("tripItems")
          .withIndex("by_notion", (q) => q.eq("notionId", notion._id))
          .collect()
      : [];
    const { pins, routes } = open ? await mapOf(ctx, notion._id) : { pins: [], routes: [] };

    return {
      refusal: null,
      title: notion.title,
      blurb: notion.blurb,
      mood: notion.mood,
      place:
        notion.placeName === PLACE_TO_BE_DECIDED
          ? null
          : {
              placeId: notion.placeId ?? null,
              name: notion.placeName,
              address: notion.placeAddress,
              lat: notion.lat,
              lng: notion.lng,
            },
      startsAt: notion.startsAt ?? null,
      stops: items
        .sort((a, b) => a.order - b.order)
        .slice(0, MAX_DRAFT_STOPS)
        .map(({ label, timeLabel, lat, lng, placeId, placeName }) => ({
          label,
          timeLabel,
          lat,
          lng,
          placeId,
          placeName,
        })),
      mapItems: pins.length + routes.length,
      detailsStay: !open,
    };
  },
});

/**
 * Launches the copy as the caller's own Notion. Everything in it comes from their
 * form, apart from the map drawing. That answers the invite, and not with a yes.
 */
export const launch = mutation({
  args: {
    ...notionContentFields,
    // A sponsored listing goes through convex/sponsorship.ts, and is never a copy.
    type: v.union(v.literal("public"), v.literal("private")),
    inviteId: v.id("notionInvites"),
    bringMap: v.boolean(),
  },
  returns: v.id("notions"),
  handler: async (ctx, { inviteId, bringMap, ...content }) => {
    const found = await invited(ctx, inviteId);
    if (found.refusal !== null) throw new ConvexError(found.refusal);
    const { userId, notion } = found;

    const notionId = await insertNotion(ctx, { ...content, origin: "user", createdBy: userId });
    await ctx.db.patch(notionId, { copiedFromId: notion._id });
    if (bringMap && isOpenDoor(notion)) await copyMap(ctx, notion, notionId, userId);

    // Only now: someone who starts a copy and thinks better of it can still say yes.
    await ctx.db.patch(inviteId, { state: "declined", respondedAt: Date.now() });
    return notionId;
  },
});

async function mapOf(ctx: QueryCtx | MutationCtx, notionId: Id<"notions">) {
  const [pins, routes] = await Promise.all([
    ctx.db
      .query("mapPins")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .take(PINS_COPIED),
    ctx.db
      .query("mapRoutes")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .take(ROUTES_COPIED),
  ]);
  return { pins, routes };
}

/** Pins and routes, without who drew them. */
async function copyMap(
  ctx: MutationCtx,
  from: Doc<"notions">,
  notionId: Id<"notions">,
  userId: Id<"users">,
) {
  const { pins, routes } = await mapOf(ctx, from._id);
  const mine = { notionId, createdBy: userId, createdAt: Date.now() };
  const newPin = new Map<Id<"mapPins"> | undefined, Id<"mapPins">>();
  for (const { _id, kind, label, lat, lng, placeId, color } of pins) {
    newPin.set(
      _id,
      await ctx.db.insert("mapPins", { kind, label, lat, lng, placeId, color, ...mine }),
    );
  }
  for (const route of routes) {
    const { mode, coordinates, distanceMeters, durationSeconds, label, color } = route;
    await ctx.db.insert("mapRoutes", {
      mode,
      coordinates,
      distanceMeters,
      durationSeconds,
      label,
      color,
      startPinId: newPin.get(route.startPinId),
      endPinId: newPin.get(route.endPinId),
      ...mine,
    });
  }

  // Where the group gathers and ends only holds while the plan is in the same place.
  const copy = await ctx.db.get(notionId);
  if (copy?.lat === from.lat && copy.lng === from.lng) {
    await ctx.db.patch(notionId, {
      enterPinId: newPin.get(from.enterPinId),
      exitPinId: newPin.get(from.exitPinId),
    });
  }
}
