import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  mutation,
  MutationCtx,
  query,
  QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import {
  ASK_MS,
  AREA_RADII,
  MAX_TIMER_MS,
  MESSAGE_MAX_LENGTH,
  MIN_TIMER_MS,
  setOffLockScreen,
  setOffText,
} from "../lib/safehand";
import { areFriends, isBlocked } from "./access";
import { haversineMeters } from "./geo";
import { publicProfile, requireMember, requireUserId } from "./identity";
import { basicsOf } from "./letKnow";
import { notify } from "./notifications";
import { alertHealth } from "./push";

// Safehand: an alarm someone sets for themselves (DOCUMENTATION/safehand.md). If
// they do not respond in time, a friend who agreed beforehand is told.
//
//   set_up -> armed -> asking ("Are you okay?") -> set_off -> safe
//               \________\_____ in time: safe, or cancelled
//
// How the timer stays reliable. Every move above is one transaction on one row, and
// `tick` only ever acts on what that row says now. So a tick that runs twice does
// nothing the second time, one that is early (the user added time) does nothing at
// all, and any tick can be missed: `sweep` looks for overdue rows every minute. That
// is also why old timers are never cancelled. They are harmless.

type Ctx = QueryCtx | MutationCtx;
type Safehand = Doc<"safehands">;
type Incident = Doc<"safehandIncidents">;

const PAGE = "/safehand";
const incidentPage = (id: Id<"safehandIncidents">) => `/safehand/incident/${id}`;

const MAX_SAFEHANDS = 20;
const SWEEP_LIMIT = 200;
const LOG_LIMIT = 50;
const MAX_STOPS = 50;
const TEST_EVERY_MS = 30 * 1000;

const isOn = (row: Safehand) => row.state === "armed" || row.state === "asking";

async function nameOf(ctx: Ctx, userId: Id<"users">): Promise<string> {
  return (await ctx.db.get(userId))?.name ?? "Someone";
}

async function ownSafehand(ctx: Ctx, safehandId: Id<"safehands">): Promise<Safehand> {
  const userId = await requireUserId(ctx);
  const row = await ctx.db.get(safehandId);
  if (!row || row.userId !== userId) throw new ConvexError("That safehand is gone.");
  return row;
}

/** Still friends, and neither blocked the other. */
async function mayBeContact(ctx: Ctx, userId: Id<"users">, contactId: Id<"users">) {
  return (
    userId !== contactId &&
    (await areFriends(ctx, userId, contactId)) &&
    !(await isBlocked(ctx, userId, contactId))
  );
}

// ---------------------------------------------------------------------------
// What the contact gets. One function, used for the preview and for the real thing.
// ---------------------------------------------------------------------------

async function compose(ctx: Ctx, row: Safehand) {
  return {
    level: row.level,
    message: row.message,
    location: row.sendLocation ? row.lastLocation : undefined,
    plan: row.sendPlan && row.notionId ? await planOf(ctx, row.notionId, row.userId) : undefined,
  };
}

/** The plan and its steps, while the person is still in it. */
async function planOf(
  ctx: Ctx,
  notionId: Id<"notions">,
  userId: Id<"users">,
): Promise<Incident["plan"]> {
  const notion = await ctx.db.get(notionId);
  const membership = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
    .unique();
  if (!notion || !membership) return undefined;
  const steps = await ctx.db
    .query("tripItems")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .take(MAX_STOPS);
  return {
    ...basicsOf(notion),
    stops: steps
      .sort((a, b) => a.order - b.order)
      .map(({ label, timeLabel, placeName }) => ({ label, timeLabel, placeName })),
  };
}

// ---------------------------------------------------------------------------
// The timer
// ---------------------------------------------------------------------------

/** Moves one safehand on if its time has come. Safe to run at any time, any number of times. */
export const tick = internalMutation({
  args: { safehandId: v.id("safehands") },
  returns: v.null(),
  handler: async (ctx, { safehandId }) => {
    const row = await ctx.db.get(safehandId);
    if (!row) return null;
    const now = Date.now();
    if (row.state === "armed" && now >= row.dueAt) await ask(ctx, row, now);
    else if (row.state === "asking" && now >= (row.askUntil ?? 0)) await setOff(ctx, row, now);
    return null;
  },
});

async function ask(ctx: MutationCtx, row: Safehand, now: number) {
  // Counted from now, not from `dueAt`: if the server was late, the person still
  // gets their full time to answer.
  const askUntil = now + ASK_MS;
  await ctx.db.patch(row._id, { state: "asking", askUntil });
  await ctx.scheduler.runAt(askUntil, internal.safehand.tick, { safehandId: row._id });
  await notify(ctx, {
    userId: row.userId,
    kind: "safehand",
    text: `Are you okay? If you don’t answer, ${await nameOf(ctx, row.contactId)} will be told.`,
    link: PAGE,
    lockScreen: "Are you okay? Open Rally to answer.",
    alertForMs: ASK_MS,
  });
}

async function setOff(ctx: MutationCtx, row: Safehand, now: number) {
  // `contactLost` should have seen to this already. If it was missed, saying so
  // beats pretending that someone was told.
  if (row.contactState !== "agreed" || !(await mayBeContact(ctx, row.userId, row.contactId))) {
    await dropContact(ctx, row);
    return;
  }
  const incidentId = await ctx.db.insert("safehandIncidents", {
    safehandId: row._id,
    userId: row.userId,
    contactId: row.contactId,
    notionId: row.notionId,
    ...(await compose(ctx, row)),
    setOffAt: now,
  });
  await ctx.db.patch(row._id, { state: "set_off", askUntil: undefined });

  const [name, contactName] = [await nameOf(ctx, row.userId), await nameOf(ctx, row.contactId)];
  const noticeId = await notify(ctx, {
    userId: row.contactId,
    kind: "safehand",
    text: setOffText(row.level, name),
    link: incidentPage(incidentId),
    fromUserId: row.userId,
    lockScreen: setOffLockScreen(row.level, name),
  });
  await ctx.db.patch(incidentId, { noticeId: noticeId ?? undefined });
  await notify(ctx, {
    userId: row.userId,
    kind: "safehand",
    text: `Your safehand went off and Rally sent ${contactName} your message. If you’re fine, tell them.`,
    link: incidentPage(incidentId),
    lockScreen: "Your safehand went off. If you’re fine, open Rally to say so.",
  });
}

/**
 * The safety check (convex/crons.ts). Finds safehands whose time has passed and
 * runs each in its own transaction, so one that fails cannot hold up the rest.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const overdue = await ctx.db
      .query("safehands")
      .withIndex("by_state_and_due_at", (q) => q.eq("state", "armed").lte("dueAt", now))
      .take(SWEEP_LIMIT);
    const unanswered = await ctx.db
      .query("safehands")
      .withIndex("by_state_and_ask_until", (q) => q.eq("state", "asking").lte("askUntil", now))
      .take(SWEEP_LIMIT);
    for (const row of [...overdue, ...unanswered]) {
      await ctx.scheduler.runAfter(0, internal.safehand.tick, { safehandId: row._id });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Losing the contact
// ---------------------------------------------------------------------------

/** Turns a safehand off because nobody is behind it any more, and says so at once. */
async function dropContact(ctx: MutationCtx, row: Safehand) {
  if (row.contactState === "declined") return;
  const wasOn = isOn(row);
  await ctx.db.patch(row._id, {
    contactState: "declined",
    ...(wasOn ? { state: "set_up" as const, askUntil: undefined, lastLocation: undefined } : {}),
  });
  const name = await nameOf(ctx, row.contactId);
  // No `fromUserId`: a block between the two would stop the warning. The words are
  // the same however it happened, so they do not give a block away.
  await notify(ctx, {
    userId: row.userId,
    kind: "safehand",
    text: wasOn
      ? `Your safehand is OFF and no longer protects you: ${name} is no longer your contact.`
      : `${name} is no longer your safehand contact. Choose someone else before you turn it on.`,
    link: PAGE,
    lockScreen: wasOn
      ? "Your safehand is off and no longer protects you. Open Rally."
      : "There is news about your safehand.",
  });
}

async function contactRows(ctx: Ctx, contactId: Id<"users">, states: Safehand["state"][]) {
  const rows: Safehand[] = [];
  for (const state of states) {
    rows.push(
      ...(await ctx.db
        .query("safehands")
        .withIndex("by_contact_and_state", (q) => q.eq("contactId", contactId).eq("state", state))
        .collect()),
    );
  }
  return rows;
}

/** Call when two people stop being friends, or one blocks the other (convex/friends.ts). */
export async function contactLost(ctx: MutationCtx, a: Id<"users">, b: Id<"users">) {
  for (const [userId, contactId] of [[a, b], [b, a]]) {
    const rows = await contactRows(ctx, contactId, [
      "set_up",
      "armed",
      "asking",
      "set_off",
      "safe",
      "cancelled",
    ]);
    for (const row of rows) if (row.userId === userId) await dropContact(ctx, row);
  }
}

/** The contact's last device stopped taking alerts. Warns whoever is relying on them now. */
export const contactUnreachable = internalMutation({
  args: { contactId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { contactId }) => {
    // They may have turned alerts straight back on.
    if ((await alertHealth(ctx, contactId)) !== "none") return null;
    const name = await nameOf(ctx, contactId);
    for (const row of await contactRows(ctx, contactId, ["armed", "asking"])) {
      await notify(ctx, {
        userId: row.userId,
        kind: "safehand",
        text: `${name} no longer has working alerts. Your safehand is still on, but they’ll only see its message if they open Rally.`,
        link: PAGE,
        fromUserId: contactId,
        lockScreen: "Your safehand contact may be hard to reach. Open Rally.",
      });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Setting one up
// ---------------------------------------------------------------------------

const level = v.union(v.literal("alert"), v.literal("distress"));
const settings = {
  contactId: v.id("users"),
  trigger: v.union(v.literal("button"), v.literal("area")),
  area: v.optional(
    v.object({
      lat: v.number(),
      lng: v.number(),
      radiusMeters: v.number(),
      label: v.optional(v.string()),
    }),
  ),
  level,
  sendLocation: v.boolean(),
  sendPlan: v.boolean(),
  message: v.optional(v.string()),
};
const spot = v.object({ lat: v.number(), lng: v.number(), at: v.number() });

function isSpot({ lat, lng }: { lat: number; lng: number }) {
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/** A location as the phone read it. Its age must be true, so it cannot be in the future. */
function checkedSpot(location: { lat: number; lng: number; at: number }) {
  if (!isSpot(location) || !Number.isFinite(location.at)) {
    throw new ConvexError("That location doesn’t look right.");
  }
  return { ...location, at: Math.min(location.at, Date.now()) };
}

type Settings = Pick<
  Safehand,
  "contactId" | "trigger" | "area" | "level" | "sendLocation" | "sendPlan" | "message"
>;

async function checkedSettings(
  ctx: Ctx,
  userId: Id<"users">,
  args: Settings,
  notionId: Id<"notions"> | undefined,
): Promise<Settings> {
  if (!(await mayBeContact(ctx, userId, args.contactId))) {
    throw new ConvexError("Your contact has to be one of your friends.");
  }
  if (args.trigger === "area") {
    if (!args.area || !isSpot(args.area) || !AREA_RADII.includes(args.area.radiusMeters)) {
      throw new ConvexError("Choose the area you’ll come back to.");
    }
  }
  const message = args.message?.trim();
  if (message && message.length > MESSAGE_MAX_LENGTH) {
    throw new ConvexError(`Keep the message under ${MESSAGE_MAX_LENGTH} characters.`);
  }
  return {
    contactId: args.contactId,
    trigger: args.trigger,
    area:
      args.trigger === "area" && args.area
        ? { ...args.area, label: args.area.label?.trim().slice(0, 100) || undefined }
        : undefined,
    level: args.level,
    sendLocation: args.sendLocation,
    sendPlan: args.sendPlan && notionId !== undefined,
    message: message || undefined,
  };
}

async function askContact(ctx: MutationCtx, userId: Id<"users">, contactId: Id<"users">) {
  await notify(ctx, {
    userId: contactId,
    kind: "safehand",
    text: `${await nameOf(ctx, userId)} asks if you’ll be their safehand contact.`,
    link: PAGE,
    fromUserId: userId,
    lockScreen: "A friend asks you to be their safehand contact.",
  });
}

/** Saves a safehand and asks the contact. It protects nobody until it is turned on. */
export const create = mutation({
  args: { ...settings, notionId: v.optional(v.id("notions")) },
  returns: v.id("safehands"),
  handler: async (ctx, { notionId, ...args }) => {
    const userId = await requireUserId(ctx);
    if (notionId) await requireMember(ctx, notionId);
    if ((await rowsOf(ctx, userId)).length >= MAX_SAFEHANDS) {
      throw new ConvexError("You have a lot of safehands already. Delete one first.");
    }
    const checked = await checkedSettings(ctx, userId, args, notionId);
    const safehandId = await ctx.db.insert("safehands", {
      ...checked,
      userId,
      notionId,
      contactState: "asked",
      state: "set_up",
      dueAt: 0,
      createdAt: Date.now(),
    });
    await askContact(ctx, userId, args.contactId);
    return safehandId;
  },
});

/** Changes one that is not running. A new contact, or a step up to distress, is asked again. */
export const update = mutation({
  args: { safehandId: v.id("safehands"), ...settings },
  returns: v.null(),
  handler: async (ctx, { safehandId, ...args }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (isOn(row)) throw new ConvexError("Turn it off before you change it.");
    if (row.state === "set_off") throw new ConvexError("Say you’re fine before you change it.");
    const checked = await checkedSettings(ctx, row.userId, args, row.notionId);
    const askAgain =
      row.contactId !== args.contactId ||
      row.contactState === "declined" ||
      (row.level === "alert" && args.level === "distress");
    await ctx.db.patch(safehandId, {
      ...checked,
      ...(askAgain ? { contactState: "asked" as const } : {}),
    });
    if (askAgain) await askContact(ctx, row.userId, args.contactId);
    return null;
  },
});

/** Deletes one that is not running. Its incidents stay in the log. */
export const discard = mutation({
  args: { safehandId: v.id("safehands") },
  returns: v.null(),
  handler: async (ctx, { safehandId }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (isOn(row)) throw new ConvexError("Turn it off before you delete it.");
    if (row.state === "set_off") throw new ConvexError("Say you’re fine before you delete it.");
    await ctx.db.delete(safehandId);
    return null;
  },
});

/** The contact's yes or no. The person must know either way, so both are told. */
export const answer = mutation({
  args: { safehandId: v.id("safehands"), agree: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { safehandId, agree }) => {
    const contactId = await requireUserId(ctx);
    const row = await ctx.db.get(safehandId);
    if (!row || row.contactId !== contactId || row.contactState !== "asked") {
      throw new ConvexError("This request is no longer open.");
    }
    if (agree && !(await mayBeContact(ctx, row.userId, contactId))) {
      throw new ConvexError("You can only do this for a friend.");
    }
    await ctx.db.patch(safehandId, { contactState: agree ? "agreed" : "declined" });
    const name = await nameOf(ctx, contactId);
    await notify(ctx, {
      userId: row.userId,
      kind: "safehand",
      text: agree
        ? `${name} agreed to be your safehand contact. It’s not on yet: turn it on when you need it.`
        : `${name} can’t be your safehand contact. Choose someone else.`,
      link: PAGE,
      fromUserId: contactId,
      lockScreen: "Your safehand contact answered.",
    });
    return null;
  },
});

/** The contact stops being one. The person is told at once. */
export const withdraw = mutation({
  args: { safehandId: v.id("safehands") },
  returns: v.null(),
  handler: async (ctx, { safehandId }) => {
    const contactId = await requireUserId(ctx);
    const row = await ctx.db.get(safehandId);
    if (!row || row.contactId !== contactId) throw new ConvexError("That safehand is gone.");
    await dropContact(ctx, row);
    return null;
  },
});

/** Sends the contact a test alert. Returns the notice, to ask `push.testResult` about. */
export const testContact = mutation({
  args: { safehandId: v.id("safehands") },
  returns: v.union(v.id("notifications"), v.null()),
  handler: async (ctx, { safehandId }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (row.contactState !== "agreed") throw new ConvexError("They haven’t agreed yet.");
    if (row.lastTestAt !== undefined && Date.now() < row.lastTestAt + TEST_EVERY_MS) {
      throw new ConvexError("You just sent a test. Wait half a minute.");
    }
    await ctx.db.patch(safehandId, { lastTestAt: Date.now() });
    const name = await nameOf(ctx, row.userId);
    return await notify(ctx, {
      userId: row.contactId,
      kind: "safehand",
      text: `Just a test from ${name}, nothing is wrong. This is how you’d hear if their safehand went off.`,
      link: PAGE,
      fromUserId: row.userId,
      lockScreen: "Just a test: nothing is wrong. A friend is checking that alerts reach you.",
    });
  },
});

// ---------------------------------------------------------------------------
// Running one
// ---------------------------------------------------------------------------

function checkedDueAt(dueAt: number) {
  const now = Date.now();
  // Half a minute of slack, since choosing and sending both take time.
  if (!(dueAt >= now + MIN_TIMER_MS / 2)) throw new ConvexError("Choose a time that’s still ahead.");
  if (dueAt > now + MAX_TIMER_MS) throw new ConvexError("Choose a time within the next 14 days.");
  return dueAt;
}

/**
 * Turns it on. `dueAt` is a moment, not a length, so a tap that was stuck offline
 * cannot start a full timer hours later. `acceptNoAlerts` says the person knows
 * that their contact has no working alerts.
 */
export const arm = mutation({
  args: {
    safehandId: v.id("safehands"),
    dueAt: v.number(),
    location: v.optional(spot),
    acceptNoAlerts: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { safehandId, dueAt, location, acceptNoAlerts }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (isOn(row)) throw new ConvexError("It’s already on.");
    if (row.state === "set_off") throw new ConvexError("Say you’re fine before you turn it on again.");
    if (row.contactState !== "agreed" || !(await mayBeContact(ctx, row.userId, row.contactId))) {
      throw new ConvexError("Your contact has to agree before you can turn this on.");
    }
    if (!acceptNoAlerts && (await alertHealth(ctx, row.contactId)) !== "working") {
      throw new ConvexError(
        "Your contact has no working alerts, so they may not see the message in time.",
      );
    }
    await ctx.db.patch(safehandId, {
      state: "armed",
      dueAt: checkedDueAt(dueAt),
      askUntil: undefined,
      lastLocation: row.sendLocation && location ? checkedSpot(location) : undefined,
    });
    await ctx.scheduler.runAt(dueAt, internal.safehand.tick, { safehandId });
    return null;
  },
});

const TOO_LATE = "It has already gone off. If you’re fine, say so and your contact will be told.";

/** More time, also as an answer to "Are you okay?". */
export const extend = mutation({
  args: { safehandId: v.id("safehands"), dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { safehandId, dueAt }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (row.state === "set_off") throw new ConvexError(TOO_LATE);
    if (!isOn(row)) throw new ConvexError("This safehand isn’t on.");
    await ctx.db.patch(safehandId, {
      state: "armed",
      dueAt: checkedDueAt(dueAt),
      askUntil: undefined,
    });
    await ctx.scheduler.runAt(dueAt, internal.safehand.tick, { safehandId });
    return null;
  },
});

/** A newer "last known location", from a tap while it is on. */
export const updateLocation = mutation({
  args: { safehandId: v.id("safehands"), location: spot },
  returns: v.null(),
  handler: async (ctx, { safehandId, location }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (!isOn(row) || !row.sendLocation) {
      throw new ConvexError("This safehand isn’t keeping a location.");
    }
    await ctx.db.patch(safehandId, { lastLocation: checkedSpot(location) });
    return null;
  },
});

/** Ends it well. The location has done its job, so it is not kept. */
async function finish(ctx: MutationCtx, row: Safehand, state: "safe" | "cancelled") {
  await ctx.db.patch(row._id, { state, askUntil: undefined, lastLocation: undefined });
}

async function openIncident(ctx: Ctx, safehandId: Id<"safehands">) {
  const last = await ctx.db
    .query("safehandIncidents")
    .withIndex("by_safehand", (q) => q.eq("safehandId", safehandId))
    .order("desc")
    .first();
  return last && last.resolvedAt === undefined ? last : null;
}

/** They are fine after all: the contact is told, and the safehand can be used again. */
async function resolve(ctx: MutationCtx, incident: Incident) {
  if (incident.resolvedAt !== undefined) return;
  await ctx.db.patch(incident._id, { resolvedAt: Date.now() });
  const row = await ctx.db.get(incident.safehandId);
  if (row?.state === "set_off") await finish(ctx, row, "safe");
  // Stop retrying the alarm, so that it cannot arrive after the good news.
  const alarm = incident.noticeId && (await ctx.db.get(incident.noticeId));
  if (alarm) await ctx.db.patch(alarm._id, { alertTo: [] });
  const name = await nameOf(ctx, incident.userId);
  await notify(ctx, {
    userId: incident.contactId,
    kind: "safehand",
    text: `${name} says they’re fine.`,
    link: incidentPage(incident._id),
    fromUserId: incident.userId,
    lockScreen:
      incident.level === "distress"
        ? `${name} says they’re fine.`
        : "The friend you were checking on says they’re fine.",
  });
}

/**
 * "I'm safe". A tap that lands just after it went off means the same thing, so it
 * tells the contact rather than failing. Returns which of the two happened.
 */
export const imSafe = mutation({
  args: { safehandId: v.id("safehands") },
  returns: v.union(v.literal("stopped"), v.literal("contact_told")),
  handler: async (ctx, { safehandId }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (row.state === "set_off") {
      const incident = await openIncident(ctx, safehandId);
      if (incident) await resolve(ctx, incident);
      return "contact_told";
    }
    if (isOn(row)) await finish(ctx, row, "safe");
    return "stopped";
  },
});

/** "I'm back": one location, read when they tapped. It only counts inside the area. */
export const confirmBack = mutation({
  args: { safehandId: v.id("safehands"), location: spot },
  returns: v.object({ back: v.boolean(), distanceMeters: v.number() }),
  handler: async (ctx, { safehandId, location }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (row.state === "set_off") throw new ConvexError(TOO_LATE);
    if (!isOn(row) || !row.area) throw new ConvexError("This safehand isn’t on.");
    const here = checkedSpot(location);
    const distance = haversineMeters(here.lat, here.lng, row.area.lat, row.area.lng);
    const back = distance <= row.area.radiusMeters;
    if (back) await finish(ctx, row, "safe");
    else if (row.sendLocation) await ctx.db.patch(safehandId, { lastLocation: here });
    return { back, distanceMeters: Math.round(distance) };
  },
});

export const cancel = mutation({
  args: { safehandId: v.id("safehands") },
  returns: v.null(),
  handler: async (ctx, { safehandId }) => {
    const row = await ownSafehand(ctx, safehandId);
    if (row.state === "set_off") throw new ConvexError(TOO_LATE);
    if (isOn(row)) await finish(ctx, row, "cancelled");
    return null;
  },
});

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

/**
 * Only the person and the contact who was told, and the contact only while they are
 * still friends. Everyone else gets null, whether it exists or not.
 */
async function readableIncident(ctx: Ctx, id: string, viewerId: Id<"users">) {
  const incidentId = ctx.db.normalizeId("safehandIncidents", id);
  const incident = incidentId && (await ctx.db.get(incidentId));
  if (!incident) return null;
  if (incident.userId === viewerId) return incident;
  if (incident.contactId !== viewerId) return null;
  return (await mayBeContact(ctx, incident.userId, viewerId)) ? incident : null;
}

export const incident = query({
  // A string, because it comes from the address bar.
  args: { incidentId: v.string() },
  handler: async (ctx, { incidentId }) => {
    const viewerId = await requireUserId(ctx);
    const row = await readableIncident(ctx, incidentId, viewerId);
    if (!row) return null;
    const isMine = row.userId === viewerId;
    const notice = isMine && row.noticeId ? await ctx.db.get(row.noticeId) : null;
    return {
      _id: row._id,
      isMine,
      person: publicProfile(await ctx.db.get(row.userId)),
      contact: publicProfile(await ctx.db.get(row.contactId)),
      level: row.level,
      message: row.message,
      // Once they are fine, where they were is nobody else's business.
      location: isMine || row.resolvedAt === undefined ? row.location : undefined,
      plan: row.plan,
      setOffAt: row.setOffAt,
      contactSeenAt: row.contactSeenAt ?? null,
      resolvedAt: row.resolvedAt ?? null,
      // Did an alert get as far as the contact's phone company? For the person only.
      alert: isMine ? (notice?.alertState ?? "off") : null,
    };
  },
});

/** The contact says they have seen it, which tells the person. */
export const markSeen = mutation({
  args: { incidentId: v.id("safehandIncidents") },
  returns: v.null(),
  handler: async (ctx, { incidentId }) => {
    const viewerId = await requireUserId(ctx);
    const row = await readableIncident(ctx, incidentId, viewerId);
    if (!row || row.contactId !== viewerId) throw new ConvexError("That message is gone.");
    if (row.contactSeenAt !== undefined) return null;
    await ctx.db.patch(incidentId, { contactSeenAt: Date.now() });
    await notify(ctx, {
      userId: row.userId,
      kind: "safehand",
      text: `${await nameOf(ctx, viewerId)} has seen your safehand message.`,
      link: incidentPage(incidentId),
      fromUserId: viewerId,
      lockScreen: "Your safehand contact has seen your message.",
    });
    return null;
  },
});

export const imFine = mutation({
  args: { incidentId: v.id("safehandIncidents") },
  returns: v.null(),
  handler: async (ctx, { incidentId }) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get(incidentId);
    if (!row || row.userId !== userId) throw new ConvexError("That message is gone.");
    await resolve(ctx, row);
    return null;
  },
});

/** The caller's incidents, and those they were told about, newest first. */
export const log = query({
  args: {},
  handler: async (ctx) => {
    const viewerId = await requireUserId(ctx);
    const mine = await ctx.db
      .query("safehandIncidents")
      .withIndex("by_user", (q) => q.eq("userId", viewerId))
      .order("desc")
      .take(LOG_LIMIT);
    const received = await ctx.db
      .query("safehandIncidents")
      .withIndex("by_contact", (q) => q.eq("contactId", viewerId))
      .order("desc")
      .take(LOG_LIMIT);
    const rows = [];
    for (const row of [...mine, ...received]) {
      if (!(await readableIncident(ctx, row._id, viewerId))) continue;
      const isMine = row.userId === viewerId;
      rows.push({
        _id: row._id,
        isMine,
        otherName: await nameOf(ctx, isMine ? row.contactId : row.userId),
        level: row.level,
        setOffAt: row.setOffAt,
        contactSeenAt: row.contactSeenAt ?? null,
        resolvedAt: row.resolvedAt ?? null,
      });
    }
    return rows.sort((a, b) => b.setOffAt - a.setOffAt);
  },
});

// ---------------------------------------------------------------------------
// Reading them
// ---------------------------------------------------------------------------

async function rowsOf(ctx: Ctx, userId: Id<"users">) {
  return await ctx.db
    .query("safehands")
    .withIndex("by_user_and_state", (q) => q.eq("userId", userId))
    .take(MAX_SAFEHANDS);
}

/** The caller's safehands, all of them or one Notion's, with what the contact would get. */
export const mine = query({
  args: { notionId: v.optional(v.id("notions")) },
  handler: async (ctx, { notionId }) => {
    const userId = await requireUserId(ctx);
    const rows = (await rowsOf(ctx, userId)).filter(
      (row) => notionId === undefined || row.notionId === notionId,
    );
    rows.sort((a, b) => b.createdAt - a.createdAt);
    return await Promise.all(
      rows.map(async (row) => {
        const agreed = row.contactState === "agreed";
        const notion = row.notionId ? await ctx.db.get(row.notionId) : null;
        return {
          _id: row._id,
          contact: publicProfile(await ctx.db.get(row.contactId)),
          contactId: row.contactId,
          contactState: row.contactState,
          // Shared only by someone who agreed to be reached.
          contactAlerts: agreed ? await alertHealth(ctx, row.contactId) : null,
          notionId: row.notionId ?? null,
          notionTitle: notion?.title ?? null,
          trigger: row.trigger,
          area: row.area,
          level: row.level,
          state: row.state,
          dueAt: row.dueAt || null,
          askUntil: row.askUntil ?? null,
          sendLocation: row.sendLocation,
          sendPlan: row.sendPlan,
          message: row.message,
          incidentId: row.state === "set_off" ? ((await openIncident(ctx, row._id))?._id ?? null) : null,
          willSend: await compose(ctx, row),
        };
      }),
    );
  },
});

/** People who asked the caller to be their contact, or whose contact the caller is. */
export const forContact = query({
  args: {},
  handler: async (ctx) => {
    const contactId = await requireUserId(ctx);
    const rows = await contactRows(ctx, contactId, [
      "set_up",
      "armed",
      "asking",
      "set_off",
      "safe",
      "cancelled",
    ]);
    const open = rows.filter((row) => row.contactState !== "declined");
    return await Promise.all(
      open.map(async (row) => ({
        _id: row._id,
        person: publicProfile(await ctx.db.get(row.userId)),
        level: row.level,
        agreed: row.contactState === "agreed",
        // Whether it is on, but not until when: that is the person's own business.
        isOn: isOn(row),
      })),
    );
  },
});

/** What needs an answer now, wherever in Rally the caller is. */
export const attention = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const asking = await ctx.db
      .query("safehands")
      .withIndex("by_user_and_state", (q) => q.eq("userId", userId).eq("state", "asking"))
      .take(MAX_SAFEHANDS);
    const received = await ctx.db
      .query("safehandIncidents")
      .withIndex("by_contact", (q) => q.eq("contactId", userId))
      .order("desc")
      .take(LOG_LIMIT);
    const unseen = [];
    for (const row of received) {
      if (row.contactSeenAt !== undefined || row.resolvedAt !== undefined) continue;
      if (!(await mayBeContact(ctx, row.userId, userId))) continue;
      unseen.push({ _id: row._id, name: await nameOf(ctx, row.userId), level: row.level });
    }
    return {
      asking: await Promise.all(
        asking.map(async (row) => ({
          _id: row._id,
          askUntil: row.askUntil ?? 0,
          contactName: await nameOf(ctx, row.contactId),
        })),
      ),
      unseen,
    };
  },
});
