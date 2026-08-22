import { internalMutation, mutation, query, MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { PUBLIC_NOTION_REQUIRES_ID_CHECK } from "../lib/idCheck";

const createArgs = {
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
  createdBy: v.id("users"),
  invitedUserIds: v.array(v.id("users")),
};

// plan.md 3.5, stated on the board without a question mark: a Public Notion is
// open to a user only after an ID check. Enforced here, inside the shared
// insert, so every path into the table -- the RALLY flow, the AI builder, any
// future one -- goes through it. The UI's version of this rule is a courtesy;
// this is the rule.
//
// IDENTITY SEAM: `createdBy` still arrives as an argument (lib/devUser.ts
// convention), so a hand-rolled client could name a verified user it is not.
// When Convex Auth lands, take the creator from `await getAuthUserId(ctx)`
// instead of from args -- here and in convex/idCheck.ts, which carries the same
// note -- and this gate becomes a real trust boundary without changing.
async function assertMayCreateType(
  ctx: MutationCtx,
  type: "public" | "private" | "business",
  createdBy: Id<"users">,
) {
  if (type !== "public") return;
  const creator = await ctx.db.get(createdBy);
  if (!creator) throw new Error("Unknown user");
  if (!creator.idVerified) throw new Error(PUBLIC_NOTION_REQUIRES_ID_CHECK);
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
  },
) {
  await assertMayCreateType(ctx, args.type, args.createdBy);

  const notionId = await ctx.db.insert("notions", {
    title: args.title,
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
  });

  await ctx.db.insert("members", {
    notionId,
    userId: args.createdBy,
    role: "owner",
    joinedAt: Date.now(),
  });

  for (const userId of args.invitedUserIds) {
    if (userId === args.createdBy) continue;
    await ctx.db.insert("members", { notionId, userId, role: "member", joinedAt: Date.now() });
  }

  return notionId;
}

export const open = query({
  args: { lat: v.number(), lng: v.number(), radiusMeters: v.number() },
  handler: async (ctx, args) => {
    const candidates = await ctx.db
      .query("notions")
      .withIndex("by_state", (q) => q.eq("state", "open"))
      .collect();

    return candidates.filter(
      (n) => haversineMeters(args.lat, args.lng, n.lat, n.lng) <= args.radiusMeters,
    );
  },
});

export const get = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const notion = await ctx.db.get(notionId);
    if (!notion) return null;

    const memberRows = await ctx.db
      .query("members")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    const members = await Promise.all(
      memberRows.map(async (m) => ({ ...m, user: await ctx.db.get(m.userId) })),
    );

    return { notion, members };
  },
});

// Used by the RALLY flow (a user builds a Notion by hand).
export const create = mutation({
  args: createArgs,
  handler: insertNotion,
});

// Same insert logic, callable from the ai.ts action (actions can't touch
// ctx.db directly) — the AI Notion builder's insert path.
export const createInternal = internalMutation({
  args: createArgs,
  handler: insertNotion,
});

export const join = mutation({
  args: { notionId: v.id("notions"), userId: v.id("users") },
  handler: async (ctx, { notionId, userId }) => {
    const existing = await ctx.db
      .query("members")
      .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
      .unique();
    if (existing) return existing._id;

    return await ctx.db.insert("members", { notionId, userId, role: "member", joinedAt: Date.now() });
  },
});

export const close = mutation({
  args: { notionId: v.id("notions"), userId: v.id("users") },
  handler: async (ctx, { notionId, userId }) => {
    const notion = await ctx.db.get(notionId);
    if (!notion) throw new Error("Notion not found");
    if (notion.createdBy !== userId) throw new Error("Only the owner can close this Notion");
    await ctx.db.patch(notionId, { state: "closed" });
  },
});
