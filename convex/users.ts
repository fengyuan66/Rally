import { mutation, query } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { isUnder18, isValidBirthDate } from "../lib/age";
import { loadCircle, mayMeet } from "./access";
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
    // The caller's own row, so the email and birth date are theirs to see. No
    // other query may return either.
    return {
      ...publicProfile(user)!,
      email: user.email ?? null,
      birthDate: user.birthDate ?? null,
      allowPastActivity: user.allowPastActivity === true,
    };
  },
});

/**
 * Somebody else's profile — public fields only, never their email. Null for
 * someone the caller may not meet (convex/access.ts).
 */
export const get = query({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const circle = await loadCircle(ctx, await requireUserId(ctx));
    const user = await ctx.db.get(userId);
    return mayMeet(circle, user) ? publicProfile(user) : null;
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

/**
 * The caller's own birth date, "YYYY-MM-DD". It decides whether they can meet
 * people who are not their friends (convex/access.ts). Rally cannot check it, but
 * someone already under 18 cannot simply change their mind and become an adult.
 */
export const setBirthDate = mutation({
  args: { birthDate: v.string() },
  handler: async (ctx, { birthDate }) => {
    const userId = await requireUserId(ctx);
    if (!isValidBirthDate(birthDate)) throw new ConvexError("That isn’t a real birth date.");
    const user = await ctx.db.get(userId);
    if (user?.birthDate && isUnder18(user.birthDate) && !isUnder18(birthDate)) {
      throw new ConvexError("You can’t change your birth date from under 18 to 18 or over.");
    }
    await ctx.db.patch(userId, { birthDate });
  },
});

/** May robots use the caller's past Rally activity to suggest plans? Off by default. */
export const setAllowPastActivity = mutation({
  args: { allow: v.boolean() },
  handler: async (ctx, { allow }) => {
    await ctx.db.patch(await requireUserId(ctx), { allowPastActivity: allow });
  },
});
