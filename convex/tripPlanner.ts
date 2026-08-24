import { action, internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { requireMember, requireUserId } from "./identity";

// AI trip planner from plan.md §2: a group schedule for a Notion, built by
// GMI Cloud and then editable by hand (add/remove/reorder) by any member.
const MODEL = "google/gemini-3.5-flash-lite";
const GMI_URL = "https://api.gmi-serving.com/v1/chat/completions";

export const list = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const items = await ctx.db
      .query("tripItems")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
    return items.sort((a, b) => a.order - b.order);
  },
});

export const addItem = mutation({
  args: {
    notionId: v.id("notions"),
    label: v.string(),
    timeLabel: v.string(),
  },
  handler: async (ctx, { notionId, label, timeLabel }) => {
    const addedBy = await requireMember(ctx, notionId);
    const existing = await ctx.db
      .query("tripItems")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();
    const maxOrder = existing.reduce((max, item) => Math.max(max, item.order), -1);
    return await ctx.db.insert("tripItems", {
      notionId,
      order: maxOrder + 1,
      label,
      timeLabel,
      addedBy,
    });
  },
});

export const removeItem = mutation({
  args: { itemId: v.id("tripItems") },
  handler: async (ctx, { itemId }) => {
    const item = await ctx.db.get(itemId);
    if (!item) return;
    await requireMember(ctx, item.notionId);
    await ctx.db.delete(itemId);
  },
});

// Sets or clears a trip step's geotag (CM4). Mirrors the `notions.placeId` +
// denormalized lat/lng/name precedent: `placeId` is a cached `places` row,
// `placeName` is a client-facing label that keeps working if that row is
// later evicted.
export const setItemLocation = mutation({
  args: {
    notionId: v.id("notions"),
    itemId: v.id("tripItems"),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    placeId: v.optional(v.id("places")),
    placeName: v.optional(v.string()),
    clear: v.optional(v.boolean()),
  },
  handler: async (ctx, { notionId, itemId, lat, lng, placeId, placeName, clear }) => {
    await requireMember(ctx, notionId);
    const item = await ctx.db.get(itemId);
    if (!item || item.notionId !== notionId) throw new Error("Trip item not found");

    if (clear) {
      await ctx.db.patch(itemId, {
        lat: undefined,
        lng: undefined,
        placeId: undefined,
        placeName: undefined,
      });
      return;
    }

    if (lat === undefined || lng === undefined) {
      throw new Error("lat and lng are required to set a location");
    }
    await ctx.db.patch(itemId, { lat, lng, placeId, placeName });
  },
});

// `ids` is the full, reordered list of item ids for one Notion's itinerary.
// Rewrites `order` to match the array's position.
export const reorder = mutation({
  args: { notionId: v.id("notions"), ids: v.array(v.id("tripItems")) },
  handler: async (ctx, { notionId, ids }) => {
    await requireMember(ctx, notionId);
    for (const [index, id] of ids.entries()) {
      const item = await ctx.db.get(id);
      // Reordering one Notion's list must not be able to touch another's.
      if (!item || item.notionId !== notionId) continue;
      await ctx.db.patch(id, { order: index });
    }
  },
});

const insertArgs = {
  notionId: v.id("notions"),
  label: v.string(),
  timeLabel: v.string(),
  order: v.number(),
  addedBy: v.id("users"),
};

// Mirrors convex/ai.ts's buildNotion -> notions.createInternal pattern: the
// action calls GMI, then hands each step off to this internal mutation.
export const insertInternal = internalMutation({
  args: insertArgs,
  handler: async (ctx, { notionId, label, timeLabel, order, addedBy }) => {
    return await ctx.db.insert("tripItems", { notionId, order, label, timeLabel, addedBy });
  },
});

export const generateItinerary = action({
  args: { notionId: v.id("notions") },
  returns: v.array(v.id("tripItems")),
  // Same circular-inference issue as buildNotion in convex/ai.ts: this
  // handler reads `internal`, whose type includes this module's own
  // exports, so the explicit Promise<...> return annotation is required.
  handler: async (ctx, args): Promise<Id<"tripItems">[]> => {
    const userId = await requireUserId(ctx);
    const apiKey = process.env.GMI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GMI_API_KEY is not set on this Convex deployment. Run: npx convex env set GMI_API_KEY sk-...",
      );
    }

    const result = await ctx.runQuery(api.notions.get, { notionId: args.notionId });
    if (!result || !result.notion) throw new Error("Notion not found");
    const { notion } = result;

    const prompt = `You are Rally's trip planner. Build a short itinerary for this Notion (a real-time group activity).

Mood: "${notion.mood}"
Plan blurb: "${notion.blurb || "(none)"}"
Place: "${notion.placeName}"
Current time: ${new Date().toISOString()}.

Reply with ONLY a JSON object, no other text, matching exactly this shape:
{
  "steps": [
    { "label": "short step description, e.g. 'Grab a table'", "timeLabel": "e.g. '7:00 PM' or 'Now'" }
  ]
}
Include 3 to 6 steps, in chronological order.`;

    const response = await fetch(GMI_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 600,
        temperature: 0.7,
        response_format: { type: "json_object" },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`GMI Cloud request failed (${response.status}): ${text}`);
    }

    const data = await response.json();
    const content: string | undefined = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("GMI Cloud returned no content");

    let parsed: { steps?: { label?: string; timeLabel?: string }[] };
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error(`GMI Cloud returned non-JSON content: ${content}`);
    }

    const steps = (parsed.steps ?? []).filter(
      (s): s is { label: string; timeLabel: string } =>
        typeof s.label === "string" && typeof s.timeLabel === "string",
    );

    if (steps.length === 0) {
      throw new Error(`GMI Cloud returned no usable steps: ${content}`);
    }

    const existing = await ctx.runQuery(api.tripPlanner.list, { notionId: args.notionId });
    const startOrder = existing.reduce((max, item) => Math.max(max, item.order), -1) + 1;

    const insertedIds: Id<"tripItems">[] = [];
    for (let i = 0; i < steps.length; i++) {
      const id = await ctx.runMutation(internal.tripPlanner.insertInternal, {
        notionId: args.notionId,
        label: steps[i].label,
        timeLabel: steps[i].timeLabel,
        order: startOrder + i,
        addedBy: userId,
      });
      insertedIds.push(id);
    }

    return insertedIds;
  },
});
