import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  MutationCtx,
  QueryCtx,
} from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { requireMember, requireOwner } from "./identity";
import {
  CONNECTION_PROVIDERS,
  type ConnectionProviderId,
  getProvider,
} from "./connectionProvider";

// Outside connections (plan.md §3.3, M5). This module owns the state on the
// `notionConnections` table and is the only thing the rest of the app talks
// to. The provider seam — how a Discord URL is validated and posted to — lives
// in convex/connectionProvider.ts, so a second social app is a change there,
// not here.
//
// Two rules run through the whole file:
//   1. Only the Notion OWNER may attach, detach, view, or fire a connection.
//      Attach/detach/announce call requireOwner; the read query hides the
//      secret from everyone but the owner.
//   2. The stored `endpoint` is a secret (a Discord webhook carries its token
//      in the URL). It is never returned to a client in full — only a masked
//      form, and only to the owner.

const providerValidator = v.union(v.literal("discord"));

/** A member may only ever name a provider the app actually knows. */
function asProviderId(provider: "discord"): ConnectionProviderId {
  return provider;
}

async function connectionFor(
  ctx: QueryCtx | MutationCtx,
  notionId: Id<"notions">,
  provider: ConnectionProviderId,
): Promise<Doc<"notionConnections"> | null> {
  return await ctx.db
    .query("notionConnections")
    .withIndex("by_notion_and_provider", (q) =>
      q.eq("notionId", notionId).eq("provider", provider),
    )
    .unique();
}

const connectionSummary = v.object({
  provider: providerValidator,
  label: v.string(),
  forwardMessages: v.boolean(),
  lastPostedAt: v.optional(v.number()),
  lastError: v.optional(v.string()),
  createdAt: v.number(),
  // Present only for the owner — a masked webhook, never the raw token.
  maskedEndpoint: v.optional(v.string()),
});

/**
 * What the room's connection panel shows. Any member may see *that* a Notion
 * posts to Discord (it affects everyone in the room); only the owner also sees
 * the masked endpoint and can change anything. Returns null when nothing is
 * wired up yet.
 */
export const status = query({
  args: { notionId: v.id("notions") },
  returns: v.union(
    v.null(),
    v.object({
      isOwner: v.boolean(),
      providers: v.array(v.string()),
      connection: v.union(v.null(), connectionSummary),
    }),
  ),
  handler: async (ctx, { notionId }) => {
    const userId = await requireMember(ctx, notionId);
    const notion = await ctx.db.get(notionId);
    if (!notion) return null;
    const isOwner = notion.createdBy === userId;

    // First (and, for now, only) provider. When a second is added, this can
    // return an array; the panel already keys off `provider`.
    const row = await connectionFor(ctx, notionId, "discord");
    return {
      isOwner,
      providers: [...CONNECTION_PROVIDERS],
      connection: row
        ? {
            provider: row.provider,
            label: row.label,
            forwardMessages: row.forwardMessages,
            lastPostedAt: row.lastPostedAt,
            lastError: row.lastError,
            createdAt: row.createdAt,
            maskedEndpoint: isOwner ? getProvider(row.provider).mask(row.endpoint) : undefined,
          }
        : null,
    };
  },
});

/**
 * Attach (or replace) a connection for a Notion. Owner only. The endpoint is
 * validated by the provider — a pure check, safe in a mutation — before it is
 * stored, so a non-Discord or malformed URL never lands in the table.
 */
export const attach = mutation({
  args: {
    notionId: v.id("notions"),
    provider: providerValidator,
    endpoint: v.string(),
    forwardMessages: v.optional(v.boolean()),
  },
  returns: v.object({ label: v.string() }),
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx, args.notionId);
    const provider = getProvider(asProviderId(args.provider));

    const result = provider.validate(args.endpoint);
    if (!result.ok) throw new Error(result.reason);

    const existing = await connectionFor(ctx, args.notionId, args.provider);
    const patch = {
      notionId: args.notionId,
      provider: args.provider,
      endpoint: result.endpoint,
      label: result.label,
      createdBy: ownerId,
      createdAt: existing?.createdAt ?? Date.now(),
      // Replacing an endpoint keeps the old forwarding preference unless the
      // caller sets one; a brand-new connection defaults to off.
      forwardMessages: args.forwardMessages ?? existing?.forwardMessages ?? false,
      // A fresh endpoint clears any stale error from the previous one.
      lastError: undefined,
      lastPostedAt: existing?.lastPostedAt,
    };

    if (existing) {
      await ctx.db.replace(existing._id, patch);
    } else {
      await ctx.db.insert("notionConnections", patch);
    }
    return { label: result.label };
  },
});

/** Toggle message forwarding on an existing connection. Owner only. */
export const setForwarding = mutation({
  args: {
    notionId: v.id("notions"),
    provider: providerValidator,
    forwardMessages: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.notionId);
    const row = await connectionFor(ctx, args.notionId, args.provider);
    if (!row) throw new Error("There is no connection to change");
    await ctx.db.patch(row._id, { forwardMessages: args.forwardMessages });
    return null;
  },
});

/** Remove a connection. Owner only. */
export const detach = mutation({
  args: { notionId: v.id("notions"), provider: providerValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.notionId);
    const row = await connectionFor(ctx, args.notionId, args.provider);
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Posting — network I/O, so it lives in an action. Everything above is a
// transaction; nothing above ever calls `fetch`.
// ---------------------------------------------------------------------------

/**
 * Internal read for the action: the secret endpoint plus the fields a post is
 * built from. Internal, so returning the raw endpoint here is fine — it never
 * crosses to a client.
 */
export const postContext = internalQuery({
  args: { notionId: v.id("notions"), provider: providerValidator },
  returns: v.union(
    v.null(),
    v.object({
      connectionId: v.id("notionConnections"),
      endpoint: v.string(),
      title: v.string(),
      blurb: v.string(),
      placeName: v.string(),
      placeAddress: v.union(v.null(), v.string()),
      inviteCode: v.union(v.null(), v.string()),
      type: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    // Posting is an owner-only side effect (plan.md M5). This query is the
    // gate: called from the announce action, it inherits the caller's auth.
    await requireOwner(ctx, args.notionId);
    const row = await connectionFor(ctx, args.notionId, args.provider);
    if (!row) return null;
    const notion = await ctx.db.get(args.notionId);
    if (!notion) return null;
    return {
      connectionId: row._id,
      endpoint: row.endpoint,
      title: notion.title,
      blurb: notion.blurb,
      placeName: notion.placeName,
      placeAddress: notion.placeAddress ?? null,
      // Only a private Notion keeps its link secret; a public one is meant to
      // be shared, which is the whole point of announcing it.
      inviteCode: notion.type === "private" ? null : notion.inviteCode ?? null,
      type: notion.type,
    };
  },
});

/** Records the outcome of a post so the panel can show it. Internal. */
export const recordPost = internalMutation({
  args: {
    connectionId: v.id("notionConnections"),
    ok: v.boolean(),
    error: v.optional(v.string()),
    at: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (!row) return null;
    await ctx.db.patch(args.connectionId, {
      lastPostedAt: args.ok ? args.at : row.lastPostedAt,
      lastError: args.ok ? undefined : args.error,
    });
    return null;
  },
});

function inviteLine(appOrigin: string | undefined, inviteCode: string | null): string | null {
  if (!inviteCode) return null;
  const origin = (appOrigin ?? process.env.RALLY_APP_URL ?? "").trim().replace(/\/$/, "");
  if (!origin) return `🔗 Invite code: ${inviteCode}`;
  try {
    // Only accept an http(s) origin, so a bad arg can't build a junk link.
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return `🔗 Invite code: ${inviteCode}`;
    }
    return `🔗 Join: ${parsed.origin}/join/${inviteCode}`;
  } catch {
    return `🔗 Invite code: ${inviteCode}`;
  }
}

/**
 * Post this Notion's plan — title, place, and invite link — to the connected
 * channel. An explicit owner action, never automatic: the owner presses a
 * button in the room. Throws on failure so the panel can show what went wrong,
 * and records the outcome either way.
 */
export const announce = action({
  args: {
    notionId: v.id("notions"),
    provider: providerValidator,
    // The web app's origin, so the link points back at Rally. Optional; the
    // deployment's RALLY_APP_URL is the fallback, and a bare invite code the
    // last resort.
    appOrigin: v.optional(v.string()),
  },
  returns: v.object({ posted: v.boolean() }),
  handler: async (ctx, args): Promise<{ posted: boolean }> => {
    // The action has no db, so the owner check runs inside postContext, which
    // is a query and inherits this caller's auth. postContext throws for a
    // non-owner before any endpoint is read.
    const context = await ctx.runQuery(internal.connections.postContext, {
      notionId: args.notionId,
      provider: args.provider,
    });
    if (!context) throw new Error("Connect a channel before posting to it");

    const provider = getProvider(asProviderId(args.provider));
    const lines = [
      `📣 ${context.title}`,
      context.blurb ? context.blurb : null,
      `📍 ${context.placeName}${context.placeAddress ? ` · ${context.placeAddress}` : ""}`,
      inviteLine(args.appOrigin, context.inviteCode),
    ].filter((line): line is string => line !== null);

    try {
      await provider.post(context.endpoint, { content: lines.join("\n") });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The post failed";
      await ctx.runMutation(internal.connections.recordPost, {
        connectionId: context.connectionId,
        ok: false,
        error: message,
        at: Date.now(),
      });
      throw new Error(message);
    }

    await ctx.runMutation(internal.connections.recordPost, {
      connectionId: context.connectionId,
      ok: true,
      at: Date.now(),
    });
    return { posted: true };
  },
});

/**
 * Forward one room message to every connection that opted into forwarding.
 * Scheduled from convex/messages.ts after a message is written, so the send
 * mutation itself never does network I/O. Best-effort: a failed forward is
 * recorded but never blocks the chat.
 */
export const forwardMessage = internalAction({
  args: { notionId: v.id("notions"), authorName: v.string(), body: v.string() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const targets = await ctx.runQuery(internal.connections.forwardTargets, {
      notionId: args.notionId,
    });
    for (const target of targets) {
      const provider = getProvider(asProviderId(target.provider));
      try {
        await provider.post(target.endpoint, {
          content: `💬 **${args.authorName}**: ${args.body}`,
        });
        await ctx.runMutation(internal.connections.recordPost, {
          connectionId: target.connectionId,
          ok: true,
          at: Date.now(),
        });
      } catch (cause) {
        await ctx.runMutation(internal.connections.recordPost, {
          connectionId: target.connectionId,
          ok: false,
          error: cause instanceof Error ? cause.message : "The forward failed",
          at: Date.now(),
        });
      }
    }
    return null;
  },
});

/** The endpoints that asked for message forwarding. Internal. */
export const forwardTargets = internalQuery({
  args: { notionId: v.id("notions") },
  returns: v.array(
    v.object({
      connectionId: v.id("notionConnections"),
      provider: providerValidator,
      endpoint: v.string(),
    }),
  ),
  handler: async (ctx, { notionId }) => {
    const rows = await ctx.db
      .query("notionConnections")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
    return rows
      .filter((row) => row.forwardMessages)
      .map((row) => ({ connectionId: row._id, provider: row.provider, endpoint: row.endpoint }));
  },
});
