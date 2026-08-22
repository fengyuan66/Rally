import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

const ADJECTIVES = ["Midnight", "Sunny", "Quiet", "Chaotic", "Swift", "Cozy"];
const ANIMALS = ["Otter", "Falcon", "Panda", "Fox", "Heron", "Lynx"];

function randomName() {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const b = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
  return `${a} ${b}`;
}

// Stands in for real auth (see plan.md M3). The client generates an id once
// and keeps it in localStorage — this mutation just creates the row behind it.
export const ensureUser = mutation({
  args: { name: v.optional(v.string()) },
  handler: async (ctx, { name }) => {
    return await ctx.db.insert("users", {
      name: name?.trim() || randomName(),
      blurb: "",
      avatarSeed: Math.random().toString(36).slice(2),
      idVerified: false,
    });
  },
});

export const get = query({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    return await ctx.db.get(userId);
  },
});
