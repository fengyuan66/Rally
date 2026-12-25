import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { MOODS } from "../lib/moods";
import { VENUES } from "./venues";
import { ensureCheckIn } from "./checkins";

const DEMO_USERS = [
  { key: "maya", name: "Maya", blurb: "third-year, always down for food" },
  { key: "ethan", name: "Ethan", blurb: "night owl, plays pickup basketball" },
  { key: "leo", name: "Leo", blurb: "into board games and chaos" },
  { key: "sofia", name: "Sofia", blurb: "studying for finals but needs a break" },
  { key: "priya", name: "Priya", blurb: "new to Victoria, exploring" },
  { key: "jonah", name: "Jonah", blurb: "here for literally anything" },
  { key: "ava", name: "Ava", blurb: "loves a good walk" },
  { key: "marcus", name: "Marcus", blurb: "will try anything once" },
] as const;

const DEMO_NOTIONS = [
  {
    key: "harbour-wander",
    title: "Harbour coffee & a wander",
    blurb: "A low-key walk with a warm drink and good conversation.",
    mood: "chill",
    venueIndex: 0,
    ownerKey: "maya",
  },
  {
    key: "market-snack-run",
    title: "Market Square snack run",
    blurb: "Trying something new, then deciding where the afternoon goes.",
    mood: "food",
    venueIndex: 1,
    ownerKey: "leo",
  },
  {
    key: "beacon-hill-reset",
    title: "Beacon Hill reset",
    blurb: "Fresh air, a short loop, and a proper study break.",
    mood: "outdoors",
    venueIndex: 2,
    ownerKey: "sofia",
  },
] as const;

// Idempotent, Victoria-local demo data. Run with:
// npx convex run seed:seedVictoria '{}' --push
//
// These `users` rows are profiles only: they have no authAccounts row, so
// nobody can sign in as them. They exist to populate the map and to give the
// AI Notion builder someone to invite.
export const seedVictoria = internalMutation({
  args: {},
  returns: v.object({ users: v.number(), notions: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const users = new Map<string, Id<"users">>();

    for (let i = 0; i < DEMO_USERS.length; i++) {
      const demo = DEMO_USERS[i];
      const existing = await ctx.db
        .query("users")
        .withIndex("by_demo_key", (q) => q.eq("demoKey", demo.key))
        .unique();
      const user = {
        name: demo.name,
        blurb: demo.blurb,
        avatarSeed: `demo-victoria-${demo.key}`,
        idVerified: false,
        // Without one they would count as under 18 and be hidden from everyone.
        birthDate: "2000-01-01",
        demoKey: demo.key,
      };
      const userId = existing ? existing._id : await ctx.db.insert("users", user);
      if (existing) await ctx.db.patch(userId, user);
      users.set(demo.key, userId);

      const venue = VENUES[i % VENUES.length];
      const existingStatus = await ctx.db
        .query("statuses")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      const status = {
        userId,
        mood: MOODS[i % MOODS.length].id,
        freeText: "",
        lat: venue.lat + ((i % 3) - 1) * 0.001,
        lng: venue.lng + ((i % 2) - 0.5) * 0.001,
        radiusMeters: 5_000,
        lastSeenAt: now,
        active: true,
        isDemo: true,
      };
      if (existingStatus) await ctx.db.patch(existingStatus._id, status);
      else await ctx.db.insert("statuses", status);
    }

    for (const demo of DEMO_NOTIONS) {
      const venue = VENUES[demo.venueIndex];
      const ownerId = users.get(demo.ownerKey);
      if (!ownerId) throw new Error(`Missing demo owner: ${demo.ownerKey}`);

      const existing = await ctx.db
        .query("notions")
        .withIndex("by_demo_key", (q) => q.eq("demoKey", demo.key))
        .unique();
      const notion = {
        title: demo.title,
        blurb: demo.blurb,
        mood: demo.mood,
        placeName: venue.name,
        lat: venue.lat,
        lng: venue.lng,
        leaveInMinutes: 15,
        walkMinutes: 8,
        type: "public" as const,
        origin: "user" as const,
        state: "open" as const,
        createdBy: ownerId,
        createdAt: now,
        demoKey: demo.key,
      };
      const notionId = existing ? existing._id : await ctx.db.insert("notions", notion);
      if (existing) await ctx.db.patch(notionId, notion);

      const ownerMembership = await ctx.db
        .query("members")
        .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", ownerId))
        .unique();
      if (!ownerMembership) {
        await ctx.db.insert("members", { notionId, userId: ownerId, role: "owner", joinedAt: now });
      }
      // Idempotent, like the rest of this seeder: the demo owner gets the same
      // pending check-in row a real join would create.
      await ensureCheckIn(ctx, notionId, ownerId);
    }

    return { users: DEMO_USERS.length, notions: DEMO_NOTIONS.length };
  },
});
