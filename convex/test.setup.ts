/// <reference types="vite/client" />
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

// Shared by every convex/*.test.ts. Convex skips files with two dots in the name,
// so this never reaches a deployment.

const modules = import.meta.glob(["./**/*.ts", "!./**/*.test.ts"]);

export function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
export type T = ReturnType<typeof setup>;

export const HERE = { lat: 48.4284, lng: -123.3656 };
export const NEARBY = { ...HERE, radiusMeters: 5000 };

const ADULT = "1995-06-15";

/** A birth date that makes someone exactly this many years old, give or take days. */
export function bornYearsAgo(years: number): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  date.setUTCDate(date.getUTCDate() - 7);
  return date.toISOString().slice(0, 10);
}

/**
 * A signed-in person. An adult unless told otherwise; pass `birthDate: null` for
 * someone who never gave one. Use `.query` and `.mutation` to act as them.
 */
export async function person(
  t: T,
  name: string,
  options: Partial<Omit<Doc<"users">, "birthDate">> & { birthDate?: string | null } = {},
) {
  const { birthDate = ADULT, ...rest } = options;
  const id = await t.run((ctx) =>
    ctx.db.insert("users", { name, idVerified: true, birthDate: birthDate ?? undefined, ...rest }),
  );
  // @convex-dev/auth puts "<user id>|<session id>" in the subject.
  return Object.assign(t.withIdentity({ subject: `${id}|session` }), { id, name });
}
export type Person = Awaited<ReturnType<typeof person>>;

/** Makes two people friends directly, skipping the request. */
export async function befriend(t: T, a: Person, b: Person) {
  await t.run((ctx) =>
    ctx.db.insert("friendships", {
      fromUserId: a.id,
      toUserId: b.id,
      state: "accepted",
      createdAt: Date.now(),
    }),
  );
}

export async function makeNotion(
  owner: Person,
  options: {
    type?: "public" | "private";
    invite?: Person[];
    joinPassword?: string;
    requiresApproval?: boolean;
    memberCap?: number;
    title?: string;
  } = {},
): Promise<Id<"notions">> {
  return await owner.mutation(api.notions.create, {
    title: options.title ?? "Dumpling run",
    blurb: "",
    mood: "food",
    placeName: "Chinatown",
    ...HERE,
    leaveInMinutes: 0,
    walkMinutes: 5,
    type: options.type ?? "private",
    origin: "user",
    invitedUserIds: (options.invite ?? []).map((p) => p.id),
    joinPassword: options.joinPassword,
    requiresApproval: options.requiresApproval,
    memberCap: options.memberCap,
  });
}

export async function namesIn(t: T, notionId: Id<"notions">): Promise<string[]> {
  return await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("members")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
    const users = await Promise.all(rows.map((row) => ctx.db.get(row.userId)));
    return users.map((user) => user?.name ?? "?").sort();
  });
}

/** Raises someone's hand, right here and right now, unless told otherwise. */
export async function raiseHand(t: T, who: Person, options: Partial<Doc<"statuses">> = {}) {
  await t.run((ctx) =>
    ctx.db.insert("statuses", {
      userId: who.id,
      mood: "food",
      freeText: "",
      ...HERE,
      radiusMeters: 5000,
      lastSeenAt: Date.now(),
      active: true,
      ...options,
    }),
  );
}
