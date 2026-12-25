import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  MutationCtx,
  query,
  QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { isBlocked } from "./access";
import { requireUserId } from "./identity";
import { notify } from "./notifications";

// Phone and browser alerts, through the browser's own push system. Nothing calls
// this file to send one: `notify` in convex/notifications.ts does, for every kind
// of notice. convex/pushSend.ts talks to the push services.
//
// A `pushSubscriptions` row is a SECRET: whoever holds it can send alerts to that
// device. Never return one to a client, and never log one.

const MAX_DEVICES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How long after each try the next one is due. After the last, it has failed. */
const TRY_AGAIN_AFTER_MS = [20_000, 60_000, 5 * 60_000, 20 * 60_000];

/** What a lock screen may show when the sender of a notice said nothing better. */
const LOCK_SCREEN: Record<Doc<"notifications">["kind"], string> = {
  friend: "You have news from a friend.",
  invite: "You have a new invite.",
  plan: "There is news about one of your plans.",
  lobby: "There is news from the Lobby.",
  party: "There is news about your party.",
  supervision: "There is news from Supervision mode.",
  safehand: "There is news about a safehand.",
  let_know: "A friend let you know about their plan.",
  general: "You have something new in Rally.",
};

const alertOptions = {
  lockScreen: v.optional(v.string()),
  alertForMs: v.optional(v.number()),
};

/**
 * The key pair that proves an alert is from Rally. Null until someone sets all
 * three on the deployment, and then alerts are off while the rest still works.
 */
export function alertKeys() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

async function devicesOf(ctx: QueryCtx | MutationCtx, userId: Id<"users">) {
  return await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_DEVICES);
}

/** Where to alert this person. Empty if they have no alerts, or Rally has no keys. */
export async function alertDevices(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<Id<"pushSubscriptions">[]> {
  if (!alertKeys()) return [];
  return (await devicesOf(ctx, userId)).map((device) => device._id);
}

/**
 * Can this person be alerted, as far as Rally can tell? "failing": they turned
 * alerts on, but the last try did not get through on any device.
 */
export type AlertHealth = "working" | "failing" | "none" | "server_off";

export async function alertHealth(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<AlertHealth> {
  if (!alertKeys()) return "server_off";
  const devices = await devicesOf(ctx, userId);
  if (devices.length === 0) return "none";
  const works = devices.some(
    (device) => (device.lastFailedAt ?? 0) <= (device.lastSucceededAt ?? device.createdAt),
  );
  return works ? "working" : "failing";
}

// ---------------------------------------------------------------------------
// Sending. `tryAlert` is a mutation because Convex guarantees that a scheduled
// mutation runs once, while an action may be lost halfway. So the action only
// sends, and the next `tryAlert` picks up whatever it did not confirm.
// ---------------------------------------------------------------------------

export async function queueAlert(
  ctx: MutationCtx,
  notificationId: Id<"notifications">,
  options: { lockScreen?: string; alertForMs?: number },
) {
  await ctx.scheduler.runAfter(0, internal.push.tryAlert, { notificationId, attempt: 0, ...options });
}

export const tryAlert = internalMutation({
  args: { notificationId: v.id("notifications"), attempt: v.number(), ...alertOptions },
  returns: v.null(),
  handler: async (ctx, args) => {
    const notice = await ctx.db.get(args.notificationId);
    if (!notice || !notice.alertTo?.length) return null;
    const tooLate =
      args.alertForMs !== undefined && Date.now() >= notice.createdAt + args.alertForMs;
    // Trying again for something already read would only confuse. Except for a
    // safehand: an inbox left open on a laptop reads itself, and proves nothing.
    const seen = args.attempt > 0 && notice.read && notice.kind !== "safehand";
    if (tooLate || seen || args.attempt >= TRY_AGAIN_AFTER_MS.length) {
      await ctx.db.patch(notice._id, {
        alertTo: [],
        ...(notice.alertState === "waiting" ? { alertState: "failed" as const } : {}),
      });
      return null;
    }
    await ctx.scheduler.runAfter(0, internal.pushSend.send, {
      notificationId: notice._id,
      lockScreen: args.lockScreen,
      alertForMs: args.alertForMs,
    });
    await ctx.scheduler.runAfter(TRY_AGAIN_AFTER_MS[args.attempt], internal.push.tryAlert, {
      ...args,
      attempt: args.attempt + 1,
    });
    return null;
  },
});

/** Everything the action needs, or null when nothing may be sent any more. */
export const delivery = internalQuery({
  args: { notificationId: v.id("notifications"), ...alertOptions },
  handler: async (ctx, args) => {
    const notice = await ctx.db.get(args.notificationId);
    const keys = alertKeys();
    if (!notice || !keys) return null;
    // Checked again here, because a block may have come after the notice.
    if (notice.fromUserId && (await isBlocked(ctx, notice.userId, notice.fromUserId))) return null;
    const devices = await Promise.all((notice.alertTo ?? []).map((id) => ctx.db.get(id)));
    return {
      keys,
      // A device that has since moved to someone else is left out.
      devices: devices
        .filter((device) => device !== null)
        .filter((device) => device.userId === notice.userId)
        .map(({ _id, endpoint, p256dh, auth }) => ({ _id, endpoint, p256dh, auth })),
      urgent: notice.kind === "safehand" || notice.kind === "supervision",
      forMs: args.alertForMs ?? DAY_MS,
      message: {
        body: args.lockScreen ?? LOCK_SCREEN[notice.kind],
        link: notice.link ?? "/inbox",
        // A repeat of the same notice replaces the first instead of adding to it.
        tag: notice._id,
        urgent: notice.kind === "safehand",
      },
    };
  },
});

export const recordResults = internalMutation({
  args: {
    notificationId: v.id("notifications"),
    results: v.array(
      v.object({
        deviceId: v.id("pushSubscriptions"),
        // "gone": the browser threw the subscription away, so it never works again.
        outcome: v.union(v.literal("sent"), v.literal("gone"), v.literal("failed")),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { notificationId, results }) => {
    const done = new Set<Id<"pushSubscriptions">>();
    for (const { deviceId, outcome } of results) {
      if (outcome !== "failed") done.add(deviceId);
      const device = await ctx.db.get(deviceId);
      if (!device) continue;
      if (outcome === "gone") await removeDevice(ctx, device);
      else if (outcome === "sent") await ctx.db.patch(deviceId, { lastSucceededAt: Date.now() });
      else await ctx.db.patch(deviceId, { lastFailedAt: Date.now() });
    }
    const notice = await ctx.db.get(notificationId);
    if (!notice) return null;
    const alertTo = (notice.alertTo ?? []).filter((id) => !done.has(id));
    const sent = notice.alertState === "sent" || results.some((r) => r.outcome === "sent");
    await ctx.db.patch(notificationId, {
      alertTo,
      alertState: sent ? "sent" : alertTo.length > 0 ? "waiting" : "failed",
    });
    return null;
  },
});

/** The notice may no longer be sent, for example because of a block. */
export const dropAlert = internalMutation({
  args: { notificationId: v.id("notifications") },
  returns: v.null(),
  handler: async (ctx, { notificationId }) => {
    if (await ctx.db.get(notificationId)) {
      await ctx.db.patch(notificationId, { alertTo: [], alertState: "off" });
    }
    return null;
  },
});

/** Deletes a device, and warns anyone whose safehand was counting on it. */
async function removeDevice(ctx: MutationCtx, device: Doc<"pushSubscriptions">) {
  await ctx.db.delete(device._id);
  if ((await devicesOf(ctx, device.userId)).length === 0) {
    await ctx.scheduler.runAfter(0, internal.safehand.contactUnreachable, {
      contactId: device.userId,
    });
  }
}

// ---------------------------------------------------------------------------
// Turning alerts on and off
// ---------------------------------------------------------------------------

// Rally's server sends to whatever address a browser hands over, so only the
// push services of real browsers are accepted: Chrome and most others, Firefox,
// Safari, and Edge.
const PUSH_HOSTS =
  /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;

function isPushEndpoint(endpoint: string): boolean {
  if (endpoint.length > 2000) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && url.port === "" && PUSH_HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

async function deviceAt(ctx: QueryCtx | MutationCtx, endpoint: string) {
  return await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
    .unique();
}

/** The caller's alerts. `publicKey` is null when alerts are off for all of Rally. */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return {
      publicKey: alertKeys()?.publicKey ?? null,
      deviceCount: (await devicesOf(ctx, userId)).length,
      health: await alertHealth(ctx, userId),
    };
  },
});

/** Is this browser, which knows its own address, one of the caller's devices? */
export const isOn = query({
  args: { endpoint: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { endpoint }) => {
    const userId = await requireUserId(ctx);
    return (await deviceAt(ctx, endpoint))?.userId === userId;
  },
});

/** Remembers this browser. One browser belongs to one person: the latest. */
export const subscribe = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  returns: v.null(),
  handler: async (ctx, { endpoint, p256dh, auth }) => {
    const userId = await requireUserId(ctx);
    if (!alertKeys()) throw new ConvexError("Alerts are off for all of Rally right now.");
    const base64url = /^[A-Za-z0-9_-]+$/;
    if (
      !isPushEndpoint(endpoint) ||
      p256dh.length > 200 ||
      auth.length > 100 ||
      !base64url.test(p256dh) ||
      !base64url.test(auth)
    ) {
      throw new ConvexError("Rally can’t send alerts to this browser yet.");
    }

    const existing = await deviceAt(ctx, endpoint);
    if (existing?.userId === userId) {
      await ctx.db.patch(existing._id, { p256dh, auth });
      return null;
    }
    if (existing) await removeDevice(ctx, existing);

    const devices = await devicesOf(ctx, userId);
    if (devices.length >= MAX_DEVICES) await ctx.db.delete(devices[0]._id);
    await ctx.db.insert("pushSubscriptions", {
      userId,
      endpoint,
      p256dh,
      auth,
      createdAt: Date.now(),
    });
    return null;
  },
});

export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  returns: v.null(),
  handler: async (ctx, { endpoint }) => {
    const userId = await requireUserId(ctx);
    const device = await deviceAt(ctx, endpoint);
    if (device?.userId === userId) await removeDevice(ctx, device);
    return null;
  },
});

/** Sends the caller an alert, to see whether it arrives. */
export const testMine = mutation({
  args: {},
  returns: v.union(v.id("notifications"), v.null()),
  handler: async (ctx): Promise<Id<"notifications"> | null> => {
    return await notify(ctx, {
      userId: await requireUserId(ctx),
      kind: "general",
      text: "This was a test of your alerts.",
      link: "/safehand",
      lockScreen: "Test alert. Your Rally alerts work.",
    });
  },
});

/** How a test the caller sent is getting on. "sent" does not mean anyone saw it. */
export const testResult = query({
  args: { noticeId: v.id("notifications") },
  handler: async (ctx, { noticeId }) => {
    const userId = await requireUserId(ctx);
    const notice = await ctx.db.get(noticeId);
    if (!notice || (notice.fromUserId ?? notice.userId) !== userId) return null;
    return notice.alertState ?? "off";
  },
});
