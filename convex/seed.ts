import { internalMutation } from "./_generated/server";
import { MOODS } from "../lib/moods";
import { VENUES } from "./venues";

const NAMES = ["Maya", "Ethan", "Leo", "Sofia", "Priya", "Jonah", "Ava", "Marcus"];
const BLURBS = [
  "third-year, always down for food",
  "night owl, plays pickup basketball",
  "into board games and chaos",
  "studying for finals but needs a break",
  "new to Evanston, exploring",
  "here for literally anything",
  "loves a good walk",
  "will try anything once",
];

// Populates ~8 fake nearby users with active statuses around the seed
// venues, so the AI Notion builder has something to assemble on a fresh
// database. Run once from the Convex dashboard after `npx convex dev`.
export const seedNearby = internalMutation({
  args: {},
  handler: async (ctx) => {
    const created: string[] = [];

    for (let i = 0; i < NAMES.length; i++) {
      const venue = VENUES[i % VENUES.length];
      const mood = MOODS[i % MOODS.length];

      const userId = await ctx.db.insert("users", {
        name: NAMES[i],
        blurb: BLURBS[i],
        avatarSeed: NAMES[i].toLowerCase(),
        idVerified: false,
      });

      await ctx.db.insert("statuses", {
        userId,
        mood: mood.id,
        freeText: "",
        // Jitter a little around the venue so points don't stack exactly.
        lat: venue.lat + (Math.random() - 0.5) * 0.004,
        lng: venue.lng + (Math.random() - 0.5) * 0.004,
        radiusMeters: 2000,
        lastSeenAt: Date.now(),
        active: true,
      });

      created.push(NAMES[i]);
    }

    return created;
  },
});
