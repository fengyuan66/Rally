import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { optionalUserId, publicProfile, requireUserId } from "./identity";

// Identity now comes from @convex-dev/auth (plan.md M3). The row this reads is
// the same row the auth provider creates — see convex/schema.ts.

/** The signed-in user's own profile, or null when signed out. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const userId = await optionalUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user) return null;
    // The caller's own row, so the email is theirs to see.
    return { ...publicProfile(user)!, email: user.email ?? null };
  },
});

/** Somebody else's profile — public fields only, never their email. */
export const get = query({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    await requireUserId(ctx);
    return publicProfile(await ctx.db.get(userId));
  },
});

// Lets a user edit their own about-me profile (plan.md section 2). Only the
// fields provided are patched, so callers can update name/blurb independently.
export const updateProfile = mutation({
  args: {
    name: v.optional(v.string()),
    blurb: v.optional(v.string()),
  },
  handler: async (ctx, { name, blurb }) => {
    const userId = await requireUserId(ctx);
    const patch: Record<string, string> = {};
    if (name !== undefined && name.trim()) patch.name = name.trim();
    if (blurb !== undefined) patch.blurb = blurb.trim();
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(userId, patch);
    }
  },
});
