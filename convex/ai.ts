import { action } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { haversineMeters } from "./geo";
import { VENUES } from "./venues";
import { requireUserId } from "./identity";
import { getWalkingRouteCached } from "./walking";
import { closedDuring } from "../lib/openingHours";
import { placeRegionAt } from "../lib/placeRegions";

// deepseek-ai/DeepSeek-R1 (GMI's documented example id) 404s on this
// account's serverless endpoint. gemini-3.5-flash-lite is fast, cheap, and
// available — see the model list at `npx convex run debug:listGmiModels`
// (removed after verifying this) if it ever needs swapping again.
const MODEL = "google/gemini-3.5-flash-lite";
const GMI_URL = "https://api.gmi-serving.com/v1/chat/completions";

/** Plans stay close by, however far the person is searching for people. */
const MAX_PLAN_RADIUS_METERS = 8_000;
/** A place must stay open this long after the plan is made. */
const PLAN_WINDOW_MINUTES = 60;
/** Nearest places looked through for one of every kind. */
const KINDS_SEARCHED = 400;
/** Outside every imported region; Rally's cities are all on Pacific time today. */
const DEFAULT_TIME_ZONE = "America/Vancouver";

// Assembles a Notion (group + place + plan) from who's nearby right now.
// This is the AI Notion builder from plan.md §2.
export const buildNotion = action({
  args: {
    mood: v.string(),
    freeText: v.string(),
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
  },
  returns: v.id("notions"),
  // The explicit Promise<Id<"notions">> return annotation (not just
  // `returns` above) breaks a self-referential type cycle: this handler
  // reads `internal`, whose type is built from every module's exports —
  // including this one's.
  handler: async (ctx, args): Promise<Id<"notions">> => {
    const userId = await requireUserId(ctx);
    const apiKey = process.env.GMI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GMI_API_KEY is not set on this Convex deployment. Run: npx convex env set GMI_API_KEY sk-...",
      );
    }

    const candidates = await ctx.runQuery(api.statuses.nearby, {
      lat: args.lat,
      lng: args.lng,
      radiusMeters: args.radiusMeters,
      limit: 12,
    });

    if (candidates.length === 0) {
      throw new Error(
        `No one else is active within ${(args.radiusMeters / 1000).toFixed(1)} km. Expand the search radius and try again.`,
      );
    }

    const candidateLines = candidates
      .filter((c) => c.user)
      .map((c) => `- id=${c.user!._id} name=${c.user!.name} mood=${c.status.mood} blurb=${c.user!.blurb || "(none)"}`)
      .join("\n");

    // Real places around the requester, mood-filtered.
    const placeRadius = Math.min(args.radiusMeters, MAX_PLAN_RADIUS_METERS);
    const closest = await ctx.runQuery(api.places.nearby, {
      lat: args.lat,
      lng: args.lng,
      radiusMeters: placeRadius,
      mood: args.mood,
      limit: 60,
    });
    // A plan leaves within 20 minutes and lasts a while, so leave out places
    // whose hours say they are closed now or will be within the hour. Places
    // with unknown hours stay in (places-data.md phase 3).
    const timeZone = placeRegionAt(args.lat, args.lng)?.timeZone ?? DEFAULT_TIME_ZONE;
    const now = new Date();
    const isOpen = (p: { openingHours?: string }) =>
      !closedDuring(p.openingHours, now, PLAN_WINDOW_MINUTES, timeZone);
    const open = closest.filter(isOpen);

    // Someone who wrote what they want may mean a kind of place their mood does
    // not cover ("grocery run"). Offer the nearest of every other kind too, and
    // let the model judge: no kind of place is ruled out.
    const others: typeof closest = [];
    if (args.freeText.trim()) {
      const anywhere = await ctx.runQuery(api.places.nearby, {
        lat: args.lat,
        lng: args.lng,
        radiusMeters: placeRadius,
        limit: KINDS_SEARCHED,
      });
      const kinds = new Set<string>();
      for (const p of anywhere) {
        const kind = p.icon ?? p.category;
        if (kinds.has(kind) || !isOpen(p)) continue;
        kinds.add(kind);
        others.push(p);
      }
    }
    if (closest.length > 0 && open.length === 0 && others.length === 0) {
      throw new Error("Every place Rally knows around here looks closed right now. Try a wider radius or another mood.");
    }
    // Downtown, the closest few are whatever shares the block. Offer the most
    // notable of a wider set instead.
    const notable = [...open].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0)).slice(0, 20);
    const offered = new Set(notable.map((p) => p._id));
    const places = [...notable, ...others.filter((p) => !offered.has(p._id))];

    // The fixtures stand in for an empty table in Victoria. Anywhere else they
    // would send people to another city, so say there is nothing to offer.
    const fixtures = VENUES.filter((v) => haversineMeters(args.lat, args.lng, v.lat, v.lng) <= placeRadius);
    if (places.length === 0 && fixtures.length === 0) {
      throw new Error("Rally doesn't know any places to meet around here yet. Create a Notion and drop a pin instead.");
    }

    const venueLines = (
      places.length > 0
        ? places.map(
            (p) =>
              `- ${p.name} [${p.category}${p.icon && p.icon !== p.category ? `, ${p.icon}` : ""}${p.address ? `, ${p.address}` : ""}] (lat=${p.lat}, lng=${p.lng}, ${p.distanceMeters} m away)`,
          )
        : fixtures.map((v) => `- ${v.name} (lat=${v.lat}, lng=${v.lng})`)
    ).join("\n");

    const prompt = `You are Rally's Notion builder. A Notion is a real-time group activity: a small group of people, a place, and a plan.

The requesting user wants: mood="${args.mood}", extra detail="${args.freeText || "(none)"}".
Current time: ${new Date().toISOString()}.

Nearby active users to choose from (pick 2-5 who best fit the mood):
${candidateLines}

Real nearby places to choose from (pick exactly one; copy its name and coordinates verbatim).
Any kind of place can be the right one, shops and supermarkets included. If the extra detail asks for or implies a kind of place, choose that kind; otherwise choose what fits the mood:
${venueLines}

Reply with ONLY a JSON object, no other text, matching exactly this shape:
{
  "title": "short punchy plan name, e.g. 'Midnight Dumpling Run'",
  "blurb": "one sentence describing the plan",
  "placeName": "one of the place names above, verbatim",
  "lat": <that place's lat>,
  "lng": <that place's lng>,
  "leaveInMinutes": <integer 5-20>,
  "invitedUserIds": ["<one or more of the user ids above>"]
}`;

    const response = await fetch(GMI_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 800,
        temperature: 0.8,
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

    let plan: {
      title?: string;
      blurb?: string;
      placeName?: string;
      lat?: number;
      lng?: number;
      leaveInMinutes?: number;
      invitedUserIds?: string[];
    };
    try {
      plan = JSON.parse(content);
    } catch {
      throw new Error(`GMI Cloud returned non-JSON content: ${content}`);
    }

    if (!plan.title || !plan.placeName || typeof plan.lat !== "number" || typeof plan.lng !== "number") {
      throw new Error(`GMI Cloud returned an incomplete plan: ${content}`);
    }

    // Same distrust as the ids below: the model is allowed to pick a place,
    // not to invent its coordinates. Snap back to the real ones by name; when
    // a chain was offered twice, its coordinates say which branch was meant.
    const { lat: planLat, lng: planLng } = plan as { lat: number; lng: number };
    const chosen = places
      .filter((p) => p.name.toLowerCase() === plan.placeName!.toLowerCase())
      .sort(
        (a, b) =>
          haversineMeters(planLat, planLng, a.lat, a.lng) - haversineMeters(planLat, planLng, b.lat, b.lng),
      )[0];
    if (chosen) {
      plan.lat = chosen.lat;
      plan.lng = chosen.lng;
      plan.placeName = chosen.name;
    }

    // Never trust hallucinated ids: only invite users we actually offered.
    const validIds = new Set<string>(
      candidates.map((c) => c.user?._id).filter((id): id is Id<"users"> => Boolean(id)),
    );
    const invitedUserIds = (plan.invitedUserIds ?? []).filter((id) =>
      validIds.has(id),
    ) as Id<"users">[];

    if (invitedUserIds.length === 0) {
      throw new Error(`GMI Cloud didn't invite anyone valid: ${content}`);
    }

    const walking = await getWalkingRouteCached(ctx, [{ lat: args.lat, lng: args.lng }, { lat: plan.lat, lng: plan.lng }]);
    const notionId = await ctx.runMutation(internal.notions.createInternal, {
      title: plan.title,
      blurb: plan.blurb ?? "",
      mood: args.mood,
      placeName: plan.placeName,
      lat: plan.lat,
      lng: plan.lng,
      leaveInMinutes: plan.leaveInMinutes ?? 10,
      walkMinutes: Math.max(1, Math.ceil(walking.durationSeconds / 60)),
      type: "private",
      origin: "ai",
      createdBy: userId,
      invitedUserIds,
    });

    return notionId;
  },
});
