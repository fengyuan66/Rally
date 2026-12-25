"use node";

import { v } from "convex/values";
import { sendNotification, WebPushError } from "web-push";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const TIMEOUT_MS = 10_000;

type Outcome = "sent" | "gone" | "failed";

/**
 * Hands one alert to the push service of each device it still has to reach.
 * Never log the error itself: it holds the device's secret address.
 */
export const send = internalAction({
  args: {
    notificationId: v.id("notifications"),
    lockScreen: v.optional(v.string()),
    alertForMs: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.runQuery(internal.push.delivery, args);
    if (!job) {
      await ctx.runMutation(internal.push.dropAlert, { notificationId: args.notificationId });
      return null;
    }

    const results = await Promise.all(
      job.devices.map(
        async (device): Promise<{ deviceId: Id<"pushSubscriptions">; outcome: Outcome }> => {
          try {
            await sendNotification(
              { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
              JSON.stringify(job.message),
              {
                vapidDetails: job.keys,
                TTL: Math.ceil(job.forMs / 1000),
                urgency: job.urgent ? "high" : "normal",
                timeout: TIMEOUT_MS,
              },
            );
            return { deviceId: device._id, outcome: "sent" };
          } catch (error) {
            const code = error instanceof WebPushError ? error.statusCode : null;
            const gone = code === 404 || code === 410;
            if (!gone) console.warn(`An alert was not accepted (${code ?? "no answer"}).`);
            return { deviceId: device._id, outcome: gone ? "gone" : "failed" };
          }
        },
      ),
    );
    await ctx.runMutation(internal.push.recordResults, {
      notificationId: args.notificationId,
      results,
    });
    return null;
  },
});
