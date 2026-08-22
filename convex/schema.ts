import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  users: defineTable({
    name: v.string(),
    blurb: v.string(),
    avatarSeed: v.string(),
    idVerified: v.boolean(),
  }),

  // The "real-time market for human availability" from Daydream.md —
  // one active row per user who currently wants to do something.
  statuses: defineTable({
    userId: v.id("users"),
    mood: v.string(),
    freeText: v.string(),
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    lastSeenAt: v.number(),
    active: v.boolean(),
  })
    .index("by_active", ["active"])
    .index("by_user", ["userId"]),

  notions: defineTable({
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
    state: v.union(v.literal("open"), v.literal("active"), v.literal("closed")),
    createdBy: v.id("users"),
    createdAt: v.number(),
  }).index("by_state", ["state"]),

  members: defineTable({
    notionId: v.id("notions"),
    userId: v.id("users"),
    role: v.union(v.literal("owner"), v.literal("member")),
    joinedAt: v.number(),
  })
    .index("by_notion", ["notionId"])
    .index("by_user", ["userId"]),

  messages: defineTable({
    notionId: v.id("notions"),
    userId: v.id("users"),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_notion", ["notionId"]),
});
