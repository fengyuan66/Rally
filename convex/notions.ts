import { internalMutation, mutation, query, MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { ensureCheckIn, markNoShows } from "./checkins";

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
  await ensureCheckIn(ctx, notionId, args.createdBy);

  for (const userId of args.invitedUserIds) {
    if (userId === args.createdBy) continue;
    await ctx.db.insert("members", { notionId, userId, role: "member", joinedAt: Date.now() });
    await ensureCheckIn(ctx, notionId, userId);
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
    if (existing) {
      // A rejoin still needs the check-in row (rows predating the check-in
      // system, or a member added before it shipped).
      await ensureCheckIn(ctx, notionId, userId);
      return existing._id;
    }

    const memberId = await ctx.db.insert("members", { notionId, userId, role: "member", joinedAt: Date.now() });
    // The check-in starts here, at join time, and stays pending until the user
    // opts into a single location read at the place (plan.md section 5).
    await ensureCheckIn(ctx, notionId, userId);
    return memberId;
  },
});

export const close = mutation({
  args: { notionId: v.id("notions"), userId: v.id("users") },
  handler: async (ctx, { notionId, userId }) => {
    const notion = await ctx.db.get(notionId);
    if (!notion) throw new Error("Notion not found");
    if (notion.createdBy !== userId) throw new Error("Only the owner can close this Notion");
    await ctx.db.patch(notionId, { state: "closed" });
    // Closing the Notion is what settles the no-show question, so a member who
    // arrived late still counts as arrived.
    await markNoShows(ctx, notionId);
  },
});
