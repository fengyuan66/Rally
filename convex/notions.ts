import { internalMutation, mutation, query, MutationCtx, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { publicProfile, requireMember, requireOwner, requireUserId } from "./identity";
import { ensureCheckIn, markNoShows } from "./checkins";
import {
  digestsMatch,
  hashJoinPassword,
  newInviteCode,
  newSalt,
  normalizeInviteCode,
} from "./joinSecret";
import {
  MAX_JOIN_PASSWORD_LENGTH,
  MEMBER_CAP_MAX,
  MEMBER_CAP_MIN,
  MIN_JOIN_PASSWORD_LENGTH,
  normalizeJoinName,
} from "../lib/notionJoin";

// The creator is never a client argument: `create` takes it from ctx.auth and
// `createInternal` is only reachable from the AI action, which does the same.
const notionFields = {
  title: v.string(),
  blurb: v.string(),
  mood: v.string(),
  placeName: v.string(),
  lat: v.number(),
  lng: v.number(),
  leaveInMinutes: v.number(),
  walkMinutes: v.number(),
  type: v.union(v.literal("public"), v.literal("private"), v.literal("business")),
  origin: v.union(v.literal("ai"), v.literal("user")),
  invitedUserIds: v.array(v.id("users")),
  // The RALLY flow's lobby settings. Every one is optional so the AI path,
  // which fills none of them, keeps working unchanged.
  startsAt: v.optional(v.number()),
  memberCap: v.optional(v.number()),
  placeId: v.optional(v.id("places")),
  placeAddress: v.optional(v.string()),
  // Plaintext, exactly once, on its way to convex/joinSecret.ts. Never stored.
  joinPassword: v.optional(v.string()),
};

/**
 * What anyone signed in may see of a Notion: everything except the two
 * secrets. `inviteCode` is the invite link, so handing it to a stranger would
 * defeat the link; the password digest never leaves the server at all.
 */
function publicNotion(notion: Doc<"notions">) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured off, deliberately dropped
  const { inviteCode: _code, joinPassword: _password, ...rest } = notion;
  return { ...rest, hasJoinPassword: notion.joinPassword !== undefined };
}

/** Members additionally get the invite link, so they can pass it on. */
function memberNotion(notion: Doc<"notions">) {
  return { ...publicNotion(notion), inviteCode: notion.inviteCode ?? null };
}

async function memberCount(ctx: QueryCtx | MutationCtx, notionId: Id<"notions">): Promise<number> {
  const rows = await ctx.db
    .query("members")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  return rows.length;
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
 * The one place a `members` row is written after creation. Enforces the two
 * rules the lobby owns: a closed Notion takes nobody, and a full Notion takes
 * nobody. Returns the existing membership unchanged on a rejoin, so a second
 * click on an invite link is never an error.
 */
async function addMember(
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

  if (notion.state === "closed") throw new Error("This Notion is closed");
  if (notion.memberCap !== undefined) {
    const count = await memberCount(ctx, notion._id);
    if (count >= notion.memberCap) throw new Error("This Notion is full");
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
  return memberId;
}

async function insertNotion(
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
    invitedUserIds: Id<"users">[];
    startsAt?: number;
    memberCap?: number;
    placeId?: Id<"places">;
    placeAddress?: string;
    joinPassword?: string;
  },
) {
  // The RALLY flow permits public Notions only after ID verification. Keep
  // this rule on the server so a modified client cannot expose an unverified
  // user's activity publicly.
  if (args.type === "public") {
    const creator = await ctx.db.get(args.createdBy);
    if (!creator?.idVerified) {
      throw new Error("Complete ID verification before creating a public Notion");
    }
  }

  const title = args.title.trim();
  if (!title) throw new Error("Give your Notion a title");

  const invited = [...new Set(args.invitedUserIds)].filter((id) => id !== args.createdBy);
  const memberCap = validateMemberCap(args.memberCap);
  if (memberCap !== undefined && invited.length + 1 > memberCap) {
    throw new Error("You invited more people than the member cap allows");
  }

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
    createdAt: Date.now(),
    startsAt: args.startsAt,
    memberCap,
    placeId: args.placeId,
    placeAddress: args.placeAddress,
    // Every Notion gets a link at birth, so an owner can share one without
    // going through a settings screen first.
    inviteCode: newInviteCode(),
    joinKey: normalizeJoinName(title),
    joinPassword: args.joinPassword ? hashOrThrow(args.joinPassword) : undefined,
  });

  await ctx.db.insert("members", {
    notionId,
    userId: args.createdBy,
    role: "owner",
    joinedAt: Date.now(),
  });
  await ensureCheckIn(ctx, notionId, args.createdBy);

  for (const userId of invited) {
    await ctx.db.insert("members", { notionId, userId, role: "member", joinedAt: Date.now() });
    await ensureCheckIn(ctx, notionId, userId);
  }

  return notionId;
}

export const open = query({
  args: { lat: v.number(), lng: v.number(), radiusMeters: v.number() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const candidates = await ctx.db
      .query("notions")
      .withIndex("by_state", (q) => q.eq("state", "open"))
      .collect();

    return (
      candidates
        // A private Notion never appears in public discovery. Its owner still
        // sees it on their map, even outside the usual nearby-radius rule, so
        // it remains easy to get back to the room they created.
        .filter((n) => n.type !== "private" || n.createdBy === userId)
        .filter(
          (n) =>
            (n.type === "private" && n.createdBy === userId) ||
            haversineMeters(args.lat, args.lng, n.lat, n.lng) <= args.radiusMeters,
        )
        .map(publicNotion)
    );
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

    // Members see each other's about-me profile, not each other's email.
    const members = await Promise.all(
      memberRows.map(async (m) => ({ ...m, user: publicProfile(await ctx.db.get(m.userId)) })),
    );

    const isMember = memberRows.some((m) => m.userId === userId);
    return {
      notion: isMember ? memberNotion(notion) : publicNotion(notion),
      members,
      memberCount: memberRows.length,
      isFull: notion.memberCap !== undefined && memberRows.length >= notion.memberCap,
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

// Same insert logic, callable from the ai.ts action (actions can't touch
// ctx.db directly) — the AI Notion builder's insert path. `createdBy` is an
// argument here because the action already resolved it from ctx.auth, and
// internal functions aren't reachable from a client.
export const createInternal = internalMutation({
  args: { ...notionFields, createdBy: v.id("users") },
  handler: insertNotion,
});

export const join = mutation({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireUserId(ctx);
    const notion = await ctx.db.get(notionId);
    if (!notion) throw new Error("Notion not found");

    const alreadyIn = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    // A private Notion has no open door: use the invite link or the name and
    // password. Members and people invited at creation fall through to the
    // rejoin path above.
    if (!alreadyIn && notion.type === "private" && notion.createdBy !== userId) {
      throw new Error("This Notion is private. Use its invite link or its join password.");
    }

    return await addMember(ctx, notion, userId);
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
    if (!notion) return null;

    const count = await memberCount(ctx, notion._id);
    const membership = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notion._id).eq("userId", userId))
      .unique();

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
      walkMinutes: notion.walkMinutes,
      memberCount: count,
      memberCap: notion.memberCap ?? null,
      isFull: notion.memberCap !== undefined && count >= notion.memberCap,
      // The link alone is the credential when there is no password. When there
      // is one, the link narrows the search and the password still decides.
      needsPassword: notion.joinPassword !== undefined,
      alreadyMember: membership !== null,
    };
  },
});

export const joinByInvite = mutation({
  args: { code: v.string(), password: v.optional(v.string()) },
  handler: async (ctx, { code, password }) => {
    const userId = await requireUserId(ctx);
    const notion = await ctx.db
      .query("notions")
      .withIndex("by_invite_code", (q) => q.eq("inviteCode", normalizeInviteCode(code)))
      .unique();
    if (!notion) throw new Error("That invite link is not valid any more");

    const alreadyIn = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notion._id).eq("userId", userId))
      .unique();

    // The password is the door, not a lock the room keeps re-checking: a
    // member following their own link back in is not asked again.
    if (!alreadyIn && notion.joinPassword && notion.createdBy !== userId) {
      const digest = hashJoinPassword(password ?? "", notion.joinPassword.salt);
      if (!digestsMatch(digest, notion.joinPassword.hash)) {
        throw new Error("Wrong password for this Notion");
      }
    }

    await addMember(ctx, notion, userId);
    return notion._id;
  },
});

/**
 * The board's "join a Notion by its name and password, not by a friend
 * request" (plan.md 3.3). Names are not unique, so every Notion under that
 * name is tried and the password picks one. A caller learns nothing from a
 * failure: an unknown name and a wrong password give the same message.
 */
export const joinByName = mutation({
  args: { name: v.string(), password: v.string() },
  handler: async (ctx, { name, password }) => {
    const userId = await requireUserId(ctx);
    const candidates = await ctx.db
      .query("notions")
      .withIndex("by_join_key", (q) => q.eq("joinKey", normalizeJoinName(name)))
      .collect();

    for (const notion of candidates) {
      if (notion.state === "closed" || !notion.joinPassword) continue;
      const digest = hashJoinPassword(password, notion.joinPassword.salt);
      if (!digestsMatch(digest, notion.joinPassword.hash)) continue;
      await addMember(ctx, notion, userId);
      return notion._id;
    }

    throw new Error("No open Notion matches that name and password");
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
      type: notion.type,
      state: notion.state,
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
        patch.memberCap = cap;
      }
    }

    if (args.joinPassword !== undefined) {
      patch.joinPassword = args.joinPassword === null ? undefined : hashOrThrow(args.joinPassword);
    }

    // Rotating burns the old link. It is how an owner un-shares a link that
    // has already gone out.
    if (args.rotateInvite) patch.inviteCode = newInviteCode();

    if (Object.keys(patch).length > 0) await ctx.db.patch(args.notionId, patch);
  },
});

export const close = mutation({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireOwner(ctx, notionId);
    await ctx.db.patch(notionId, { state: "closed" });
    // Closing the Notion is what settles the no-show question, so a member who
    // arrived late still counts as arrived.
    await markNoShows(ctx, notionId);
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
  },
});
