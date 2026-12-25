import { internalMutation, mutation, query, MutationCtx } from "./_generated/server";
import { ConvexError, Infer, v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { assertMayJoin, hasStrangers, joinRefusal, loadCircle, mayJoin, memberIds } from "./access";
import { haversineMeters, latBand } from "./geo";
import { publicProfile, requireMember, requireOwner, requireUserId } from "./identity";
import { ensureCheckIn, markNoShows } from "./checkins";
import { robotsGuests, sendInvite, withdrawInvites } from "./invites";
import { tryPassword } from "./joinGuesses";
import { addMember, assertNotEnded, memberCount } from "./membership";
import { callOff, setMinimum } from "./planMinimum";
import { isRobotPlace } from "./robotPlaces";
import {
  digestsMatch,
  hashJoinPassword,
  newInviteCode,
  newSalt,
  normalizeInviteCode,
} from "./joinSecret";
import {
  HOUSE_RULES_MAX_LENGTH,
  MAX_DRAFT_STOPS,
  MAX_JOIN_PASSWORD_LENGTH,
  MEMBER_CAP_MAX,
  MEMBER_CAP_MIN,
  MIN_JOIN_PASSWORD_LENGTH,
  normalizeJoinName,
} from "../lib/notionJoin";

/** A trip stop drafted before the Notion exists: by its maker, the helper, or a copy. */
export const draftStop = v.object({
  label: v.string(),
  timeLabel: v.string(),
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
  placeId: v.optional(v.id("places")),
  placeName: v.optional(v.string()),
});

// The content of a Notion, without the two fields the caller may not freely
// choose: `type` and `origin`. The RALLY form (`create`) supplies both, but the
// sponsorship action (convex/sponsorship.ts) forces them to
// "business" / "user", so it imports this base and adds `businessName` instead.
export const notionContentFields = {
  title: v.string(),
  blurb: v.string(),
  mood: v.string(),
  placeName: v.string(),
  lat: v.number(),
  lng: v.number(),
  leaveInMinutes: v.number(),
  walkMinutes: v.number(),
  invitedUserIds: v.array(v.id("users")),
  // The RALLY flow's lobby settings. Every one is optional so the AI path,
  // which fills none of them, keeps working unchanged.
  startsAt: v.optional(v.number()),
  endsAt: v.optional(v.number()),
  memberCap: v.optional(v.number()),
  requiresApproval: v.optional(v.boolean()),
  houseRules: v.optional(v.string()),
  placeId: v.optional(v.id("places")),
  placeAddress: v.optional(v.string()),
  // Plaintext, exactly once, on its way to convex/joinSecret.ts. Never stored.
  joinPassword: v.optional(v.string()),
  // Both or neither: too few yeses by then and the plan is off. The number
  // includes the owner. See convex/planMinimum.ts.
  minYeses: v.optional(v.number()),
  answerBy: v.optional(v.number()),
  // The trip it starts out with. More are added in the room.
  stops: v.optional(v.array(draftStop)),
};

// The creator is never a client argument: `create` takes it from ctx.auth and
// `createInternal` is only reachable from an action, which does the same.
const notionFields = {
  ...notionContentFields,
  type: v.union(v.literal("public"), v.literal("private"), v.literal("business")),
  origin: v.union(v.literal("ai"), v.literal("user")),
};

// The payment record written onto a Business / Sponsored Notion. Must match the
// `sponsor` object in convex/schema.ts. The value comes from the DOCUMENTED
// STUB in convex/sponsorshipProvider.ts — no real charge is made yet.
const sponsorValidator = v.object({
  businessName: v.string(),
  provider: v.string(),
  reference: v.string(),
  amountCents: v.number(),
});

/**
 * What anyone signed in may see of a Notion: everything except its secrets.
 * `inviteCode` is the invite link, so handing it to a stranger would defeat the
 * link; the password digest never leaves the server at all; and `copiedFromId`
 * would point at someone else's plan.
 */
function publicNotion(notion: Doc<"notions">) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured off, deliberately dropped
  const { inviteCode: _code, joinPassword: _password, copiedFromId: _source, ...rest } = notion;
  return { ...rest, hasJoinPassword: notion.joinPassword !== undefined };
}

/** Members additionally get the invite link, so they can pass it on. */
function memberNotion(notion: Doc<"notions">) {
  return { ...publicNotion(notion), inviteCode: notion.inviteCode ?? null };
}

function validateMemberCap(cap: number | undefined): number | undefined {
  if (cap === undefined) return undefined;
  if (!Number.isFinite(cap)) throw new Error("Member cap must be a number");
  const rounded = Math.round(cap);
  if (rounded < MEMBER_CAP_MIN || rounded > MEMBER_CAP_MAX) {
    throw new Error(`Member cap must be between ${MEMBER_CAP_MIN} and ${MEMBER_CAP_MAX}`);
  }
  return rounded;
}

function validateHouseRules(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > HOUSE_RULES_MAX_LENGTH) {
    throw new Error(`House rules must be ${HOUSE_RULES_MAX_LENGTH} characters or fewer`);
  }
  return trimmed;
}

function hashOrThrow(password: string) {
  if (password.length < MIN_JOIN_PASSWORD_LENGTH || password.length > MAX_JOIN_PASSWORD_LENGTH) {
    throw new Error(
      `A join password is between ${MIN_JOIN_PASSWORD_LENGTH} and ${MAX_JOIN_PASSWORD_LENGTH} characters`,
    );
  }
  const salt = newSalt();
  return { salt, hash: hashJoinPassword(password, salt) };
}

/**
 * Every Notion is made here. `createdBy` must come from the session, or be a robot.
 * Also called by convex/copyNotion.ts, and by convex/robots.ts with `awaitingOwner`.
 */
export async function insertNotion(
  ctx: MutationCtx,
  args: {
    title: string;
    blurb: string;
    mood: string;
    placeName: string;
    lat: number;
    lng: number;
    leaveInMinutes: number;
    walkMinutes: number;
    type: "public" | "private" | "business";
    origin: "ai" | "user";
    createdBy: Id<"users">;
    /** `createdBy` is a robot, so nobody is in the plan until the first yes. */
    awaitingOwner?: true;
    invitedUserIds: Id<"users">[];
    startsAt?: number;
    endsAt?: number;
    memberCap?: number;
    requiresApproval?: boolean;
    houseRules?: string;
    placeId?: Id<"places">;
    placeAddress?: string;
    joinPassword?: string;
    minYeses?: number;
    answerBy?: number;
    stops?: Infer<typeof draftStop>[];
    sponsor?: {
      businessName: string;
      provider: string;
      reference: string;
      amountCents: number;
    };
  },
) {
  // A public Notion appears on every nearby stranger's map, and a Business /
  // Sponsored one does too, so both are gated behind the same ID check that
  // plan.md 3.5 requires — kept on the server so a modified client cannot
  // expose an unverified user's activity to strangers.
  if (args.type === "public" || args.type === "business") {
    const creator = await ctx.db.get(args.createdBy);
    if (!creator?.idVerified) {
      throw new Error(
        args.type === "business"
          ? "Complete ID verification before sponsoring a business Notion"
          : "Complete ID verification before creating a public Notion",
      );
    }
  }

  // A `sponsor` record is the payment proof, and the only door to a business
  // Notion is convex/sponsorship.ts, which mints it. The client-facing `create`
  // mutation cannot supply one, so `type: "business"` from a client fails here.
  if (args.type === "business" && !args.sponsor) {
    throw new Error("Business Notions must be set up through the sponsorship flow");
  }
  if (args.type !== "business" && args.sponsor) {
    throw new Error("Only a Business Notion carries a sponsorship");
  }

  const title = args.title.trim();
  if (!title) throw new Error("Give your Notion a title");

  if (
    args.startsAt !== undefined &&
    args.endsAt !== undefined &&
    args.endsAt <= args.startsAt
  ) {
    throw new Error("The end time must be after the start time");
  }

  const invited = [...new Set(args.invitedUserIds)].filter((id) => id !== args.createdBy);
  // Inviting more people than fit is fine: the cap is checked at each yes.
  const memberCap = validateMemberCap(args.memberCap);

  const notionId = await ctx.db.insert("notions", {
    title,
    blurb: args.blurb,
    mood: args.mood,
    placeName: args.placeName,
    lat: args.lat,
    lng: args.lng,
    leaveInMinutes: args.leaveInMinutes,
    walkMinutes: args.walkMinutes,
    type: args.type,
    origin: args.origin,
    state: "open",
    createdBy: args.createdBy,
    awaitingOwner: args.awaitingOwner,
    createdAt: Date.now(),
    startsAt: args.startsAt,
    endsAt: args.endsAt,
    memberCap,
    requiresApproval: args.requiresApproval ? true : undefined,
    houseRules: validateHouseRules(args.houseRules),
    placeId: args.placeId,
    placeAddress: args.placeAddress,
    sponsor: args.sponsor,
    // Every Notion gets a link at birth, so an owner can share one without
    // going through a settings screen first.
    inviteCode: newInviteCode(),
    joinKey: normalizeJoinName(title),
    joinPassword: args.joinPassword ? hashOrThrow(args.joinPassword) : undefined,
  });

  if (!args.awaitingOwner) {
    await ctx.db.insert("members", {
      notionId,
      userId: args.createdBy,
      role: "owner",
      joinedAt: Date.now(),
    });
    await ensureCheckIn(ctx, notionId, args.createdBy);
  }

  const stops = (args.stops ?? []).filter((stop) => stop.label.trim());
  if (stops.length > MAX_DRAFT_STOPS) {
    throw new ConvexError(`Start with at most ${MAX_DRAFT_STOPS} stops.`);
  }
  for (const [order, stop] of stops.entries()) {
    await ctx.db.insert("tripItems", {
      ...stop,
      label: stop.label.trim(),
      notionId,
      order,
      addedBy: args.createdBy,
    });
  }

  if ((args.minYeses === undefined) !== (args.answerBy === undefined)) {
    throw new ConvexError("A minimum number of people needs a time to answer by.");
  }
  if (args.minYeses !== undefined && args.answerBy !== undefined) {
    await setMinimum(ctx, notionId, { minYeses: args.minYeses, answerBy: args.answerBy });
  }

  // Being invited is not being in: only a yes makes a member. Anyone who may not
  // be invited is skipped. A screen that needs to say so calls `invites.send`.
  for (const toUserId of invited) {
    await sendInvite(ctx, {
      notionId,
      fromUserId: args.createdBy,
      toUserId,
      sentBy: args.origin === "ai" ? "helper" : "person",
    });
  }

  return notionId;
}

/** At most this many nearby Notions, nearest first, are checked and shown. */
const OPEN_LIMIT = 200;

/**
 * Open Notions near the caller. Only ones they could join: a plan with someone
 * they may not meet (convex/access.ts) is left out, so no stranger ever sees
 * where someone under 18 is going, or where someone who blocked them is.
 */
export const open = query({
  args: { lat: v.number(), lng: v.number(), radiusMeters: v.number() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    // Read only the latitude band around the caller, not every open Notion.
    const band = latBand(args.lat, args.radiusMeters);
    const inBand = await ctx.db
      .query("notions")
      .withIndex("by_state_and_lat", (q) =>
        q.eq("state", "open").gte("lat", band.min).lte("lat", band.max),
      )
      .take(1000);
    const nearbyPublic = inBand
      .filter((n) => n.type !== "private")
      .map((n) => ({ n, distance: haversineMeters(args.lat, args.lng, n.lat, n.lng) }))
      .filter(({ distance }) => distance <= args.radiusMeters)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, OPEN_LIMIT)
      .map(({ n }) => n);

    // A private Notion never appears in public discovery. Its owner still
    // sees it on their map, even outside the usual nearby-radius rule, so
    // it remains easy to get back to the room they created.
    const own = await ctx.db
      .query("notions")
      .withIndex("by_created_by_and_state", (q) => q.eq("createdBy", userId).eq("state", "open"))
      .take(100);

    const circle = await loadCircle(ctx, userId);
    const shown = await Promise.all(
      [...nearbyPublic, ...own.filter((n) => n.type === "private")].map(async (n) => {
        const group = await memberIds(ctx, n._id);
        if (!group.includes(userId) && !(await mayJoin(ctx, circle, group))) return null;
        return { ...publicNotion(n), hasStrangers: hasStrangers(circle, group) };
      }),
    );
    return shown.filter((n) => n !== null);
  },
});

/** Every open or closed Notion the caller currently belongs to. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const memberships = await ctx.db
      .query("members")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(100);

    const rows = await Promise.all(
      memberships.map(async (membership) => {
        const notion = await ctx.db.get(membership.notionId);
        return notion ? { notion: publicNotion(notion), role: membership.role } : null;
      }),
    );

    return rows
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((a, b) => b.notion.createdAt - a.notion.createdAt);
  },
});

export const get = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireUserId(ctx);
    const notion = await ctx.db.get(notionId);
    if (!notion) return null;

    const memberRows = await ctx.db
      .query("members")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    const isMember = memberRows.some((m) => m.userId === userId);
    // Someone who may not join is not shown who is in it either.
    const circle = await loadCircle(ctx, userId);
    const refusal = await joinRefusal(ctx, circle, notionId);

    // Members see each other's about-me profile, not each other's email.
    const members = await Promise.all(
      (refusal ? [] : memberRows).map(async (m) => ({
        ...m,
        user: publicProfile(await ctx.db.get(m.userId)),
      })),
    );
    // For the people inside: how many invites are still waiting for an answer.
    const waiting = isMember
      ? await ctx.db
          .query("notionInvites")
          .withIndex("by_notion_and_state", (q) => q.eq("notionId", notionId).eq("state", "pending"))
          .take(100)
      : [];

    const isOwner = notion.createdBy === userId;

    // The caller's own request state, so a non-member can be shown "waiting for
    // the owner" instead of a JOIN button; and, for the owner, how many people
    // are waiting, so the invite tab can badge the queue.
    const myRequest = await ctx.db
      .query("joinRequests")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    // An invite the caller has not answered. It opens the door to a private or
    // approval-only Notion (see `join`), so the room page must offer JOIN.
    const myInvite = await ctx.db
      .query("notionInvites")
      .withIndex("by_notion_and_to_user", (q) => q.eq("notionId", notionId).eq("toUserId", userId))
      .unique();
    // A robot's plan nobody has joined yet exists only for the people it invited.
    if (notion.awaitingOwner && myInvite?.state !== "pending") return null;
    // Where and when a private plan is stays with the people in it or asked into
    // it. Its web address can be passed on; the invite link has its own page.
    const isAsked = myInvite?.state === "pending" || myRequest?.state === "pending";
    if (notion.type === "private" && !isMember && !isAsked) return null;
    let pendingRequestCount = 0;
    if (isOwner) {
      const pending = await ctx.db
        .query("joinRequests")
        .withIndex("by_notion_and_state", (q) => q.eq("notionId", notionId).eq("state", "pending"))
        .take(100);
      pendingRequestCount = pending.length;
    }

    // Resolved ENTER/EXIT points (collabmap.md CM5/CM6). Each is the referenced
    // pin's coordinates, or the Notion's base point when unset — so a caller
    // (the walking-route target, say) never has to load the pins itself. A pin
    // is only followed when the caller may see the plan (a member, or any
    // non-private Notion they could join); otherwise it falls back to the base point, which is
    // already public.
    const canSeePlan = isMember || (notion.type !== "private" && !refusal);
    const resolvePoint = async (pinId: Id<"mapPins"> | undefined) => {
      if (pinId && canSeePlan) {
        const pin = await ctx.db.get(pinId);
        if (pin && pin.notionId === notionId) return { lat: pin.lat, lng: pin.lng };
      }
      return { lat: notion.lat, lng: notion.lng };
    };

    return {
      notion: isMember ? memberNotion(notion) : publicNotion(notion),
      members,
      memberCount: memberRows.length,
      isFull: notion.memberCap !== undefined && memberRows.length >= notion.memberCap,
      myJoinRequest: myRequest?.state ?? null,
      isInvited: myInvite?.state === "pending",
      pendingRequestCount,
      pendingInviteCount: waiting.length,
      // Why the caller may not join (convex/access.ts), or null.
      joinRefusal: refusal,
      // Decides whether to show the safety note before joining. With nobody in it
      // yet, a robot's plan may still bring strangers it has asked.
      hasStrangers: hasStrangers(
        circle,
        notion.awaitingOwner ? await robotsGuests(ctx, notionId) : memberRows.map((m) => m.userId),
      ),
      enterPoint: await resolvePoint(notion.enterPinId),
      exitPoint: await resolvePoint(notion.exitPinId),
    };
  },
});

// Used by the RALLY flow (a user builds a Notion by hand).
export const create = mutation({
  args: notionFields,
  handler: async (ctx, args) => {
    const createdBy = await requireUserId(ctx);
    return await insertNotion(ctx, { ...args, createdBy });
  },
});

// Same insert logic, callable from an action (convex/sponsorship.ts), which can't
// touch ctx.db directly. `createdBy` is an argument here because the action
// already resolved it from ctx.auth, and internal functions aren't reachable from
// a client.
export const createInternal = internalMutation({
  args: { ...notionFields, createdBy: v.id("users"), sponsor: v.optional(sponsorValidator) },
  handler: insertNotion,
});

/**
 * The open-door join path only. Records (or re-opens) a pending request without
 * making the caller a member. Idempotent: a second tap while pending is a
 * no-op, and a previously denied request can be re-raised.
 */
async function requestToJoin(
  ctx: MutationCtx,
  notion: Doc<"notions">,
  userId: Id<"users">,
): Promise<Id<"joinRequests">> {
  if (notion.state === "closed") throw new Error("This Notion is closed");
  assertNotEnded(notion);
  // Checked before asking as well as on approval, so a request never shows
  // someone to an owner they may not meet.
  await assertMayJoin(ctx, userId, notion._id);

  const existing = await ctx.db
    .query("joinRequests")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notion._id).eq("userId", userId))
    .unique();
  if (existing) {
    if (existing.state === "denied") {
      await ctx.db.patch(existing._id, {
        state: "pending",
        createdAt: Date.now(),
        decidedAt: undefined,
        decidedBy: undefined,
      });
    }
    return existing._id;
  }

  return await ctx.db.insert("joinRequests", {
    notionId: notion._id,
    userId,
    state: "pending",
    createdAt: Date.now(),
  });
}

export const join = mutation({
  args: { notionId: v.id("notions") },
  returns: v.object({ status: v.union(v.literal("joined"), v.literal("requested")) }),
  handler: async (ctx, { notionId }) => {
    const userId = await requireUserId(ctx);
    const notion = await ctx.db.get(notionId);
    if (!notion) throw new Error("Notion not found");

    const alreadyIn = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    // Someone holding an unanswered invite was already let in by a member, so
    // joining is their yes.
    const invite = await ctx.db
      .query("notionInvites")
      .withIndex("by_notion_and_to_user", (q) => q.eq("notionId", notionId).eq("toUserId", userId))
      .unique();
    const letIn = alreadyIn !== null || invite?.state === "pending" || notion.createdBy === userId;

    // A private Notion has no open door: use an invite, the invite link, or the
    // name and password. Members fall through to the rejoin path.
    if (!letIn && notion.type === "private") {
      throw new Error("This Notion is private. Use its invite link or its join password.");
    }

    // The approval-required lobby setting (plan.md 3.3). Only the open door is
    // gated: a member rejoining, someone invited, and the owner pass straight
    // through. The invite link and the name-and-password door have their own mutations and
    // are never gated, because sharing them is itself the owner's approval.
    if (!letIn && notion.requiresApproval) {
      await requestToJoin(ctx, notion, userId);
      return { status: "requested" as const };
    }

    await addMember(ctx, notion, userId);
    return { status: "joined" as const };
  },
});

/** The owner's pending queue for an approval-required Notion. */
export const listJoinRequests = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const { blocked } = await loadCircle(ctx, await requireOwner(ctx, notionId));
    const requests = await ctx.db
      .query("joinRequests")
      .withIndex("by_notion_and_state", (q) => q.eq("notionId", notionId).eq("state", "pending"))
      .take(100);
    return await Promise.all(
      requests.filter((request) => !blocked.has(request.userId)).map(async (request) => ({
        _id: request._id,
        userId: request.userId,
        createdAt: request.createdAt,
        user: publicProfile(await ctx.db.get(request.userId)),
      })),
    );
  },
});

export const approveJoinRequest = mutation({
  args: { notionId: v.id("notions"), userId: v.id("users") },
  handler: async (ctx, { notionId, userId }) => {
    const ownerId = await requireOwner(ctx, notionId);
    const notion = await ctx.db.get(notionId);
    if (!notion) throw new Error("Notion not found");

    const request = await ctx.db
      .query("joinRequests")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    if (!request || request.state !== "pending") {
      throw new Error("No pending request from that person");
    }

    // addMember still enforces the cap, the closed state, and the end time, so
    // approving into a full or ended room fails here rather than over-filling.
    await addMember(ctx, notion, userId);
    await ctx.db.patch(request._id, {
      state: "approved",
      decidedAt: Date.now(),
      decidedBy: ownerId,
    });
  },
});

export const denyJoinRequest = mutation({
  args: { notionId: v.id("notions"), userId: v.id("users") },
  handler: async (ctx, { notionId, userId }) => {
    const ownerId = await requireOwner(ctx, notionId);
    const request = await ctx.db
      .query("joinRequests")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    if (!request || request.state !== "pending") {
      throw new Error("No pending request from that person");
    }
    await ctx.db.patch(request._id, {
      state: "denied",
      decidedAt: Date.now(),
      decidedBy: ownerId,
    });
  },
});

// ---------------------------------------------------------------------------
// Invite by link, and the name-and-password join (plan.md section 3.3).
// ---------------------------------------------------------------------------

/**
 * What the invite landing page shows before the visitor commits. Deliberately
 * thin: a title, a place, and whether a password is still needed. A code that
 * matches nothing returns null rather than throwing, so the page can say "this
 * link is dead" instead of showing an error screen.
 */
export const inviteePreview = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const userId = await requireUserId(ctx);
    const notion = await ctx.db
      .query("notions")
      .withIndex("by_invite_code", (q) => q.eq("inviteCode", normalizeInviteCode(code)))
      .unique();
    if (!notion || notion.awaitingOwner) return null;

    const count = await memberCount(ctx, notion._id);
    const membership = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notion._id).eq("userId", userId))
      .unique();
    const circle = await loadCircle(ctx, userId);

    return {
      notionId: notion._id,
      title: notion.title,
      blurb: notion.blurb,
      mood: notion.mood,
      placeName: notion.placeName,
      placeAddress: notion.placeAddress ?? null,
      type: notion.type,
      state: notion.state,
      startsAt: notion.startsAt ?? null,
      endsAt: notion.endsAt ?? null,
      houseRules: notion.houseRules ?? null,
      requiresApproval: notion.requiresApproval === true,
      sponsorName: notion.sponsor?.businessName ?? null,
      walkMinutes: notion.walkMinutes,
      memberCount: count,
      memberCap: notion.memberCap ?? null,
      isFull: notion.memberCap !== undefined && count >= notion.memberCap,
      // The link alone is the credential when there is no password. When there
      // is one, the link narrows the search and the password still decides.
      needsPassword: notion.joinPassword !== undefined,
      alreadyMember: membership !== null,
      // Why the caller may not join (convex/access.ts), or null.
      joinRefusal: await joinRefusal(ctx, circle, notion._id),
      hasStrangers: hasStrangers(circle, await memberIds(ctx, notion._id)),
    };
  },
});

/**
 * What came of a try with a password. A wrong one is an answer and not an error,
 * because an error would also undo the count of wrong tries (convex/joinGuesses.ts).
 */
const passwordOutcome = v.union(
  v.object({ status: v.literal("joined"), notionId: v.id("notions") }),
  v.object({ status: v.literal("refused"), message: v.string() }),
);

const passwordFits = (notion: Doc<"notions">, password: string) =>
  notion.joinPassword !== undefined &&
  digestsMatch(hashJoinPassword(password, notion.joinPassword.salt), notion.joinPassword.hash);

export const joinByInvite = mutation({
  args: { code: v.string(), password: v.optional(v.string()) },
  returns: passwordOutcome,
  handler: async (ctx, { code, password }): Promise<Infer<typeof passwordOutcome>> => {
    const userId = await requireUserId(ctx);
    const notion = await ctx.db
      .query("notions")
      .withIndex("by_invite_code", (q) => q.eq("inviteCode", normalizeInviteCode(code)))
      .unique();
    if (!notion) throw new ConvexError("That invite link is not valid any more");

    const alreadyIn = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notion._id).eq("userId", userId))
      .unique();

    // The password is the door, not a lock the room keeps re-checking: a
    // member following their own link back in is not asked again.
    if (!alreadyIn && notion.joinPassword && notion.createdBy !== userId) {
      if (!password) return { status: "refused", message: "This Notion has a password. Type it to join." };
      const joinKey = notion.joinKey ?? normalizeJoinName(notion.title);
      const wrong = "Wrong password for this Notion";
      const result = await tryPassword(ctx, { userId, joinKey, wrong }, () =>
        passwordFits(notion, password) ? notion : null,
      );
      if ("refused" in result) return { status: "refused", message: result.refused };
    }

    await addMember(ctx, notion, userId);
    return { status: "joined", notionId: notion._id };
  },
});

/**
 * The board's "join a Notion by its name and password, not by a friend
 * request" (plan.md 3.3). Names are not unique, so every Notion under that
 * name is tried and the password picks one. A caller learns nothing from a
 * failure: an unknown name and a wrong password give the same message, and both
 * count as a wrong try.
 */
export const joinByName = mutation({
  args: { name: v.string(), password: v.string() },
  returns: passwordOutcome,
  handler: async (ctx, { name, password }): Promise<Infer<typeof passwordOutcome>> => {
    const userId = await requireUserId(ctx);
    const joinKey = normalizeJoinName(name);
    const candidates = await ctx.db
      .query("notions")
      .withIndex("by_join_key", (q) => q.eq("joinKey", joinKey))
      .collect();

    const wrong = "No open Notion matches that name and password";
    const result = await tryPassword(
      ctx,
      { userId, joinKey, wrong },
      () => candidates.find((notion) => notion.state !== "closed" && passwordFits(notion, password)) ?? null,
    );
    if ("refused" in result) return { status: "refused", message: result.refused };
    await addMember(ctx, result.opened, userId);
    return { status: "joined", notionId: result.opened._id };
  },
});

/** The invite link and lobby state, for the people already in the room. */
export const lobby = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const notion = await ctx.db.get(notionId);
    if (!notion) return null;
    return {
      inviteCode: notion.inviteCode ?? null,
      hasJoinPassword: notion.joinPassword !== undefined,
      memberCap: notion.memberCap ?? null,
      memberCount: await memberCount(ctx, notionId),
      joinName: notion.title,
      startsAt: notion.startsAt ?? null,
      endsAt: notion.endsAt ?? null,
      requiresApproval: notion.requiresApproval === true,
      houseRules: notion.houseRules ?? null,
      sponsorName: notion.sponsor?.businessName ?? null,
      type: notion.type,
      state: notion.state,
      // The meeting place, so the owner's lobby settings can show and change it
      // (CM5, collabmap.md) — the same fields the create flow's PlacePicker set.
      placeName: notion.placeName,
      placeAddress: notion.placeAddress ?? null,
      lat: notion.lat,
      lng: notion.lng,
    };
  },
});

/**
 * The lobby system from plan.md 3.3 — "robust customisation. People can set
 * caps, etc. The owner of a Notion controls these settings." Each field is
 * independently optional: an absent key means "leave it alone", and an
 * explicit null means "remove it".
 */
export const updateLobby = mutation({
  args: {
    notionId: v.id("notions"),
    memberCap: v.optional(v.union(v.number(), v.null())),
    joinPassword: v.optional(v.union(v.string(), v.null())),
    requiresApproval: v.optional(v.boolean()),
    houseRules: v.optional(v.union(v.string(), v.null())),
    endsAt: v.optional(v.union(v.number(), v.null())),
    rotateInvite: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.notionId);
    const notion = await ctx.db.get(args.notionId);
    if (!notion) throw new Error("Notion not found");

    const patch: Partial<Doc<"notions">> = {};

    if (args.memberCap !== undefined) {
      if (args.memberCap === null) {
        patch.memberCap = undefined;
      } else {
        const cap = validateMemberCap(args.memberCap)!;
        // Lowering the cap under the people already here would be a silent
        // eviction, so it is refused instead.
        const count = await memberCount(ctx, args.notionId);
        if (cap < count) {
          throw new Error(`${count} people are already in. The cap cannot go below that.`);
        }
        if (notion.planState === "gathering" && cap < (notion.minYeses ?? 0)) {
          throw new ConvexError(`This plan needs ${notion.minYeses} people. The cap can’t go below that.`);
        }
        patch.memberCap = cap;
      }
    }

    if (args.joinPassword !== undefined) {
      patch.joinPassword = args.joinPassword === null ? undefined : hashOrThrow(args.joinPassword);
    }

    if (args.requiresApproval !== undefined) {
      patch.requiresApproval = args.requiresApproval ? true : undefined;
    }

    if (args.houseRules !== undefined) {
      patch.houseRules = args.houseRules === null ? undefined : validateHouseRules(args.houseRules);
    }

    if (args.endsAt !== undefined) {
      if (args.endsAt === null) {
        patch.endsAt = undefined;
      } else {
        if (args.endsAt < Date.now()) throw new Error("The end time is in the past");
        const startsAt = notion.startsAt;
        if (startsAt !== undefined && args.endsAt <= startsAt) {
          throw new Error("The end time must be after the start time");
        }
        patch.endsAt = args.endsAt;
      }
    }

    // Rotating burns the old link. It is how an owner un-shares a link that
    // has already gone out.
    if (args.rotateInvite) patch.inviteCode = newInviteCode();

    if (Object.keys(patch).length > 0) await ctx.db.patch(args.notionId, patch);
  },
});

/**
 * Move the Notion's meeting place (collabmap.md, plan.md map architecture).
 * Owner-only, like every other Notion-level setting. Passing a `placeId`/
 * `placeAddress` records a real OSM place; omitting them (a dropped pin) clears
 * both so a stale place link never lingers. ENTER/EXIT points that default to
 * the base (unset `enterPinId`/`exitPinId`) follow the new location for free,
 * because "base" is always read from `lat`/`lng` below.
 */
export const updateLocation = mutation({
  args: {
    notionId: v.id("notions"),
    lat: v.number(),
    lng: v.number(),
    placeName: v.string(),
    placeId: v.optional(v.id("places")),
    placeAddress: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.notionId);
    const placeName = args.placeName.trim();
    if (!placeName) throw new Error("A meeting place needs a name");
    await ctx.db.patch(args.notionId, {
      lat: args.lat,
      lng: args.lng,
      placeName,
      // A dropped pin (no placeId) must clear any previous real-place link.
      placeId: args.placeId,
      placeAddress: args.placeId ? args.placeAddress : undefined,
    });
    // A robot only asks people to public places. If the owner moves its plan
    // anywhere else, the robot's unanswered invites do not follow.
    if (!(await isRobotPlace(ctx, args))) await withdrawInvites(ctx, args.notionId, "robot");
  },
});

// Shared guard for the two mutations below: the pin must exist and belong to
// this Notion. Returns the pin so the caller can check its kind.
async function requirePinInNotion(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  pinId: Id<"mapPins">,
): Promise<Doc<"mapPins">> {
  const pin = await ctx.db.get(pinId);
  if (!pin || pin.notionId !== notionId) throw new Error("Pin not found in this Notion");
  return pin;
}

/**
 * Set the ENTER point — where the group gathers when the activity starts
 * (collabmap.md CM5). `pinId: null` resets it to the Notion's base point (the
 * default). A `kind:"end"` pin is refused: a dedicated drop-off marker is not a
 * gathering point. Owner-only, like the location itself.
 */
export const setEnterPoint = mutation({
  args: { notionId: v.id("notions"), pinId: v.union(v.id("mapPins"), v.null()) },
  handler: async (ctx, { notionId, pinId }) => {
    await requireOwner(ctx, notionId);
    if (pinId !== null) {
      const pin = await requirePinInNotion(ctx, notionId, pinId);
      if (pin.kind === "end") throw new Error("An END pin can't be the enter point");
    }
    await ctx.db.patch(notionId, { enterPinId: pinId ?? undefined });
  },
});

/**
 * Set the EXIT point — where people expect to be left after the activity ends
 * (collabmap.md CM5). `pinId: null` resets it to the base point. A `kind:"start"`
 * pin is refused, mirroring `setEnterPoint`. Owner-only.
 */
export const setExitPoint = mutation({
  args: { notionId: v.id("notions"), pinId: v.union(v.id("mapPins"), v.null()) },
  handler: async (ctx, { notionId, pinId }) => {
    await requireOwner(ctx, notionId);
    if (pinId !== null) {
      const pin = await requirePinInNotion(ctx, notionId, pinId);
      if (pin.kind === "start") throw new Error("A START pin can't be the exit point");
    }
    await ctx.db.patch(notionId, { exitPinId: pinId ?? undefined });
  },
});

export const close = mutation({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const ownerId = await requireUserId(ctx);
    await requireOwner(ctx, notionId);
    // Already closed, perhaps because it fell through: nobody is a no-show then.
    const notion = await ctx.db.get(notionId);
    if (!notion || notion.state === "closed") return;
    // Still short of its minimum, or not started yet: it never happened.
    const isAhead = notion.startsAt !== undefined && notion.startsAt > Date.now();
    if (notion.planState === "gathering" || isAhead) return await callOff(ctx, notion, ownerId);
    await ctx.db.patch(notionId, { state: "closed" });
    // Closing the Notion is what settles the no-show question, so a member who
    // arrived late still counts as arrived.
    await markNoShows(ctx, notionId);
    await withdrawInvites(ctx, notionId);
  },
});

/**
 * Leave a Notion without cancelling it. The owner has to nominate an existing
 * member first, so every open room continues to have exactly one owner.
 */
export const leave = mutation({
  args: {
    notionId: v.id("notions"),
    transferToUserId: v.optional(v.id("users")),
  },
  handler: async (ctx, { notionId, transferToUserId }) => {
    const userId = await requireUserId(ctx);
    const membership = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    if (!membership) throw new Error("You are not a member of this Notion");

    const notion = await ctx.db.get(notionId);
    if (!notion) throw new Error("Notion not found");

    if (notion.createdBy === userId) {
      if (!transferToUserId) {
        throw new Error("Choose another member to transfer ownership before leaving");
      }
      if (transferToUserId === userId) {
        throw new Error("Transfer ownership to another member before leaving");
      }

      const successor = await ctx.db
        .query("members")
        .withIndex("by_notion_and_user", (q) =>
          q.eq("notionId", notionId).eq("userId", transferToUserId),
        )
        .unique();
      if (!successor) {
        throw new Error("Ownership can only be transferred to a current member");
      }

      await ctx.db.patch(notionId, { createdBy: transferToUserId });
      await ctx.db.patch(successor._id, { role: "owner" });
    }

    await ctx.db.delete(membership._id);

    // Someone who left is not expected any more, so closing the Notion must not
    // count them as a no-show. An arrival that did happen stays on record.
    const checkIn = await ctx.db
      .query("checkIns")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    if (checkIn?.state === "pending") await ctx.db.delete(checkIn._id);
  },
});
