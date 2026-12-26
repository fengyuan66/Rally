import { v } from "convex/values";
import { internalMutation, MutationCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { friendshipBetween, isAdult, isBlocked, loadCircle, mayJoin, memberIds } from "./access";
import { roughArea } from "./geo";
import { partyMemberIds, partyOf } from "./hands";
import { newInviteCode } from "./joinSecret";
import { AREA_RADII } from "../lib/safehand";
import { MoodId } from "../lib/moods";
import { When } from "../lib/when";
import { VENUES } from "./venues";

// Demo people and plans in Victoria and northern Coquitlam. Safe to run again and again:
//
//   npx convex run seed:seedVictoria '{}' --push
//
// What it promises:
// - It writes only rows that belong to demo people: a `users` row with a `demoKey`,
//   and rows whose people are all demo people. Anything a real account made or is
//   part of stays exactly as it is, even inside a demo Notion.
// - It tells nobody anything. It never calls `notify` and schedules nothing, and no
//   demo alarm has a real person as its contact while it is on.
// - Demo people, Notions, memberships, friendships, votes, trip steps and parties
//   keep their ids, because rows of real accounts can point at them. A membership
//   or friendship made anew would also be younger than a real account's
//   supervision, which would then count as over (convex/supervision.ts).
//
// Nobody can sign in as a demo person: there is no `authAccounts` row. So most of
// this can only be seen by an account that has been let in on it. That is opt-in:
//
//   npx convex run seed:seedVictoria '{"connectEmail":"<the account’s email>"}' --push
//
// also makes that one account friends with some of them and puts it in their plans.
// Running it without the argument afterwards leaves the connection alone.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How long the timed parts, such as the plan being supervised, stay current. */
const LASTS = 6 * DAY;

/**
 * The first time from `from` on that it is this hour in UTC, so that a plan is at a
 * believable hour in Victoria (7 or 8 hours behind) whenever the demo is loaded.
 */
function nextAt(utcHour: number, from: number): number {
  const sameDay = Math.floor(from / DAY) * DAY + utcHour * HOUR;
  return sameDay >= from ? sameDay : sameDay + DAY;
}

type DemoUser = {
  name: string;
  blurb: string;
  /** Public Notions need an owner who has been through the ID check. */
  idVerified?: boolean;
  age?: number;
};

const PEOPLE = {
  maya: { name: "Maya", blurb: "third-year, always down for food", idVerified: true },
  ethan: { name: "Ethan", blurb: "night owl, plays pickup basketball" },
  leo: { name: "Leo", blurb: "into board games and chaos", idVerified: true },
  sofia: { name: "Sofia", blurb: "studying for finals but needs a break", idVerified: true },
  priya: { name: "Priya", blurb: "new to Victoria, exploring" },
  jonah: { name: "Jonah", blurb: "here for literally anything" },
  ava: { name: "Ava", blurb: "loves a good walk" },
  marcus: { name: "Marcus", blurb: "will try anything once" },
  // Under 18, so only their friends ever see them, whatever their hand says.
  robin: { name: "Robin", blurb: "skates, draws, has homework", age: 16 },
  // In northern Coquitlam, the main testing site. The rest are in Victoria.
  nina: { name: "Nina", blurb: "knows every bubble tea place in town", idVerified: true },
  omar: { name: "Omar", blurb: "new to basketball, very keen" },
  theo: { name: "Theo", blurb: "always hungry after class", idVerified: true },
  grace: { name: "Grace", blurb: "theatre kid, all grown up", idVerified: true },
  hana: { name: "Hana", blurb: "draws in parks", idVerified: true },
  felix: { name: "Felix", blurb: "just moved to Burke Mountain" },
} satisfies Record<string, DemoUser>;
type Key = keyof typeof PEOPLE;
const KEYS = Object.keys(PEOPLE) as Key[];

const FRIENDS: [Key, Key][] = [
  ["maya", "ethan"],
  ["maya", "ava"],
  ["ethan", "ava"],
  ["maya", "priya"],
  ["leo", "marcus"],
  ["robin", "maya"],
  ["robin", "ava"],
  ["nina", "omar"],
  ["theo", "grace"],
];
/** Asked, not answered yet. */
const FRIEND_REQUESTS: [from: Key, to: Key][] = [["jonah", "maya"]];

/**
 * Raised hands. They have no end time, which `isHandUp` (convex/access.ts) allows
 * only demo rows, so the Lobby is as lively next week as it is in the first hour.
 * Ava's is down: she is getting a party together.
 */
const HANDS: Partial<
  Record<Key, { when: When; mood: MoodId; text: string; openTo?: Doc<"statuses">["openTo"] }>
> = {
  maya: { when: "now", mood: "food", text: "Dumplings, anyone?" },
  jonah: { when: "now", mood: "surprise", text: "Bored. Surprise me." },
  sofia: { when: "tonight", mood: "productive", text: "Quiet café to study in", openTo: "strangers" },
  ethan: { when: "tonight", mood: "active", text: "Pickup basketball", openTo: "friends" },
  priya: { when: "weekend", mood: "active", text: "Show me your favourite walk" },
  leo: { when: "weekend", mood: "chaotic", text: "Board games, the louder the better" },
  marcus: { when: "weekend", mood: "chaotic", text: "Board games, the louder the better" },
  robin: { when: "weekend", mood: "active", text: "Skate park on Saturday?" },
  nina: { when: "now", mood: "food", text: "Bubble tea near the mall?" },
  omar: { when: "tonight", mood: "active", text: "Shooting hoops at Town Centre", openTo: "friends" },
  theo: { when: "tonight", mood: "food", text: "Late dinner, not fussy" },
  grace: { when: "weekend", mood: "surprise", text: "A show, a film, anything" },
  hana: { when: "weekend", mood: "productive", text: "Sketching outside", openTo: "strangers" },
  felix: { when: "weekend", mood: "active", text: "Show me around Burke Mountain" },
};
/** Where a hand is, as a venue number. Those not listed are at the venue with their own number. */
const HAND_AT: Partial<Record<Key, number>> = {
  nina: 16,
  omar: 11,
  theo: 13,
  grace: 12,
  hana: 14,
  felix: 15,
};
const PARTY: Key[] = ["leo", "marcus"];

type DemoNotion = Pick<Doc<"notions">, "title" | "blurb" | "type"> &
  Partial<Doc<"notions">> & { mood: MoodId; venue: number; members: Key[] };

/** The owner is the first member. */
function demoNotions(now: number) {
  const snackRun = nextAt(21, now + LASTS); // early afternoon
  const weekBegan = nextAt(17, now - DAY - 3 * HOUR); // morning, at least 3 hours ago
  const gameNight = nextAt(3, now - 2 * DAY); // evening
  return {
    "harbour-wander": {
      title: "Harbour coffee & a wander",
      blurb: "A low-key walk with a warm drink and good conversation.",
      mood: "surprise",
      venue: 0,
      type: "public",
      members: ["maya"],
    },
    // Gathering yeses: one short, so the next yes confirms it.
    "market-snack-run": {
      title: "Market Square snack run",
      blurb: "Trying something new, then deciding where the afternoon goes.",
      mood: "food",
      venue: 1,
      type: "public",
      members: ["leo", "marcus", "jonah"],
      minYeses: 4,
      answerBy: snackRun - DAY,
      startsAt: snackRun,
    },
    "beacon-hill-reset": {
      title: "Beacon Hill reset",
      blurb: "Fresh air, a short loop, and a proper study break.",
      mood: "active",
      venue: 2,
      type: "public",
      members: ["sofia"],
    },
    // Confirmed and under way, with a trip path, votes and supervision.
    "victoria-week": {
      title: "A week of Victoria with Priya",
      blurb: "Priya just moved here. A bit of the city every day, join for any of it.",
      mood: "surprise",
      venue: 0,
      type: "public",
      members: ["maya", "ethan", "ava", "priya"],
      minYeses: 3,
      answerBy: weekBegan - DAY,
      startsAt: weekBegan,
      endsAt: now + LASTS,
    },
    // Over, and ready for Afterwards. Marcus never turned up.
    "board-game-night": {
      title: "Board game night",
      blurb: "Four games, one winner, no mercy.",
      mood: "chaotic",
      venue: 6,
      type: "public",
      state: "closed",
      members: ["leo", "sofia", "jonah", "maya", "marcus"],
      createdAt: now - 3 * DAY,
      startsAt: gameNight,
      endsAt: gameNight + 4 * HOUR,
    },
    // Friends only, because Robin is under 18.
    "skate-and-hot-chocolate": {
      title: "Skate & hot chocolate",
      blurb: "Robin teaches, we fall over.",
      mood: "active",
      venue: 4,
      type: "private",
      members: ["maya", "robin", "ava"],
    },
    "town-centre-hoops": {
      title: "Hoops at Town Centre",
      blurb: "Half court, all levels, nobody keeps score.",
      mood: "active",
      venue: 11,
      type: "public",
      members: ["nina", "omar"],
      startsAt: snackRun,
    },
    // Gathering yeses: one short, like the snack run.
    "bubble-tea-run": {
      title: "Bubble tea run",
      blurb: "Everyone picks a drink for someone else.",
      mood: "food",
      venue: 16,
      type: "public",
      members: ["theo", "grace"],
      minYeses: 3,
      answerBy: snackRun - DAY,
      startsAt: snackRun,
    },
    "burke-mountain-sketching": {
      title: "Sketching on Burke Mountain",
      blurb: "Bring a pencil. Talent not needed.",
      mood: "productive",
      venue: 15,
      type: "public",
      members: ["hana", "felix"],
    },
  } satisfies Record<string, DemoNotion>;
}
type NotionKey = keyof ReturnType<typeof demoNotions>;

const ABSENT: { notion: NotionKey; who: Key }[] = [{ notion: "board-game-night", who: "marcus" }];

const INVITES: { notion: NotionKey; from: Key; to: Key; reason?: string }[] = [
  { notion: "beacon-hill-reset", from: "sofia", to: "maya", reason: "You look like you need air too." },
  { notion: "harbour-wander", from: "maya", to: "ethan" },
];

/** Where the trip goes, in order. Venue numbers, so the map can draw the path. */
const TRIP: { label: string; time: string; venue: number }[] = [
  { label: "Coffee by the water", time: "Day 1, 10:00", venue: 0 },
  { label: "Lunch in Chinatown", time: "Day 1, 12:30", venue: 6 },
  { label: "Seals at the wharf", time: "Day 2, 14:00", venue: 9 },
  { label: "Peacocks in the park", time: "Day 3, 11:00", venue: 2 },
  { label: "Sunset on Dallas Road", time: "Day 4, 16:00", venue: 5 },
];
const VOTES: { question: string; by: Key; options: { venue: number; yes: Key[] }[] }[] = [
  {
    question: "Where do we have dinner on day 2?",
    by: "maya",
    options: [
      { venue: 3, yes: ["maya", "priya"] },
      { venue: 4, yes: ["ethan"] },
      { venue: 1, yes: [] },
    ],
  },
  {
    question: "Best spot for the last evening?",
    by: "priya",
    options: [
      { venue: 5, yes: ["ava", "priya"] },
      { venue: 8, yes: ["maya"] },
    ],
  },
];
const CHAT: { notion: NotionKey; who: Key; body: string }[] = [
  { notion: "victoria-week", who: "priya", body: "Thank you all for doing this!" },
  { notion: "victoria-week", who: "ethan", body: "I vote we end every day with food." },
  { notion: "victoria-week", who: "maya", body: "Vote on dinner please, I’m hungry already." },
  { notion: "board-game-night", who: "leo", body: "Same time next week?" },
  { notion: "board-game-night", who: "sofia", body: "Only if Jonah stops hiding cards." },
];

type Ids = Record<Key, Id<"users">>;
type NotionIds = Record<NotionKey, Id<"notions">>;

export const seedVictoria = internalMutation({
  args: {
    /** The one real account to connect to the demo people. Off unless given. */
    connectEmail: v.optional(v.string()),
  },
  returns: v.object({
    users: v.number(),
    notions: v.number(),
    /** What happened to the account to connect, in words for whoever ran this. */
    connected: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { connectEmail }) => {
    const now = Date.now();
    // Friendships and memberships first: a supervision older than either is over.
    const ids = await seedPeople(ctx, now);
    const notions = await seedNotions(ctx, ids, now);
    await seedLobby(ctx, ids, now);
    await seedInvites(ctx, ids, notions, now);
    await seedPlanning(ctx, ids, notions["victoria-week"], now);
    await seedChat(ctx, ids, notions, now);
    await seedSafety(ctx, ids, notions["victoria-week"], now);

    const connected =
      connectEmail === undefined ? null : await connect(ctx, connectEmail, ids, notions, now);
    return { users: KEYS.length, notions: Object.keys(notions).length, connected };
  },
});

// ---------------------------------------------------------------------------
// People and friendships
// ---------------------------------------------------------------------------

function birthDateFor(age: number, now: number): string {
  const date = new Date(now);
  // Half a year past the birthday, so they do not turn a year older any day soon.
  date.setUTCFullYear(date.getUTCFullYear() - age, date.getUTCMonth() - 6, 1);
  return date.toISOString().slice(0, 10);
}

async function seedPeople(ctx: MutationCtx, now: number): Promise<Ids> {
  const ids = {} as Ids;
  for (const key of KEYS) {
    const person: DemoUser = PEOPLE[key];
    const row = {
      name: person.name,
      blurb: person.blurb,
      avatarSeed: `demo-victoria-${key}`,
      idVerified: person.idVerified === true,
      // Without one they would count as under 18 and be hidden from everyone.
      birthDate: person.age ? birthDateFor(person.age, now) : "2000-01-01",
      // So that robots have some past activity they may look at. Not Robin's.
      allowPastActivity: person.age === undefined,
      demoKey: key,
    };
    const existing = await ctx.db
      .query("users")
      .withIndex("by_demo_key", (q) => q.eq("demoKey", key))
      .unique();
    if (existing) await ctx.db.patch(existing._id, row);
    ids[key] = existing?._id ?? (await ctx.db.insert("users", row));
  }

  for (const [a, b] of FRIENDS) await setFriendship(ctx, ids[a], ids[b], "accepted", now);
  for (const [a, b] of FRIEND_REQUESTS) await setFriendship(ctx, ids[a], ids[b], "pending", now);
  return ids;
}

/** Changes the row there is, if any, so that it keeps its age. */
async function setFriendship(
  ctx: MutationCtx,
  fromUserId: Id<"users">,
  toUserId: Id<"users">,
  state: "accepted" | "pending",
  now: number,
) {
  const existing = await friendshipBetween(ctx, fromUserId, toUserId);
  const row = {
    fromUserId,
    toUserId,
    state,
    createdAt: now,
    respondedAt: state === "accepted" ? now : undefined,
  };
  if (!existing) await ctx.db.insert("friendships", row);
  else if (existing.state !== state) await ctx.db.patch(existing._id, row);
}

// ---------------------------------------------------------------------------
// Notions
// ---------------------------------------------------------------------------

async function seedNotions(ctx: MutationCtx, ids: Ids, now: number): Promise<NotionIds> {
  const result = {} as NotionIds;
  const all: [string, DemoNotion][] = Object.entries(demoNotions(now));
  for (const [demoKey, demo] of all) {
    const { venue, members, ...fields } = demo;
    const place = VENUES[venue];
    const existing = await ctx.db
      .query("notions")
      .withIndex("by_demo_key", (q) => q.eq("demoKey", demoKey))
      .unique();
    const row = {
      placeName: place.name,
      lat: place.lat,
      lng: place.lng,
      leaveInMinutes: 15,
      walkMinutes: 8,
      origin: "user" as const,
      state: "open" as const,
      createdAt: now,
      createdBy: ids[members[0]],
      // Someone may have passed the link on already.
      inviteCode: existing?.inviteCode ?? newInviteCode(),
      ...fields,
      // So that nobody takes a made-up plan for a real one.
      title: `[TEST] ${demo.title}`,
      demoKey,
    };
    // Replaced, not patched, so a plan that fell through last time starts afresh.
    if (existing) await ctx.db.replace(existing._id, row);
    const notionId = existing?._id ?? (await ctx.db.insert("notions", row));
    result[demoKey as NotionKey] = notionId;

    for (const key of members) {
      const isAbsent = ABSENT.some((a) => a.notion === demoKey && a.who === key);
      const attended = isAbsent ? "no_show" : "arrived";
      await setMember(ctx, notionId, ids[key], {
        role: key === members[0] ? "owner" : "member",
        checkIn: row.state === "closed" ? attended : "pending",
        at: row.createdAt,
      });
    }
    await settlePlanState(ctx, notionId);
  }
  return result;
}

/** Puts someone in, or leaves them there. Real people in the plan still come first. */
async function setMember(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  userId: Id<"users">,
  options: {
    role: Doc<"members">["role"];
    checkIn: Doc<"checkIns">["state"];
    at: number;
  },
): Promise<boolean> {
  const { role, checkIn, at } = options;
  const existing = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
    .unique();
  if (!existing) {
    // A real person in it may be under 18, or have blocked this one.
    const group = await memberIds(ctx, notionId);
    if (!(await mayJoin(ctx, await loadCircle(ctx, userId), group))) return false;
    await ctx.db.insert("members", { notionId, userId, role, joinedAt: at });
  }
  const row = {
    notionId,
    userId,
    state: checkIn,
    createdAt: at,
    resolvedAt: checkIn === "pending" ? undefined : at,
  };
  const earlier = await ctx.db
    .query("checkIns")
    .withIndex("by_notion_and_user", (q) => q.eq("notionId", notionId).eq("userId", userId))
    .unique();
  if (earlier) await ctx.db.replace(earlier._id, row);
  else await ctx.db.insert("checkIns", row);
  return true;
}

/** `confirmIfEnough` would tell everyone in the plan. This says the same, silently. */
async function settlePlanState(ctx: MutationCtx, notionId: Id<"notions">) {
  const notion = await ctx.db.get(notionId);
  if (notion?.minYeses === undefined) return;
  const enough = (await memberIds(ctx, notionId)).length >= notion.minYeses;
  await ctx.db.patch(notionId, { planState: enough ? "confirmed" : "gathering" });
}

// ---------------------------------------------------------------------------
// The Lobby
// ---------------------------------------------------------------------------

async function seedLobby(ctx: MutationCtx, ids: Ids, now: number) {
  const partyId = await setParty(ctx, ids[PARTY[0]], now);
  for (const key of PARTY) await setPartyMember(ctx, partyId, ids[key], "in", now);
  await ctx.db.patch(partyId, { state: "active" });

  // Ava's has one friend still to answer.
  const forming = await setParty(ctx, ids.ava, now);
  await setPartyMember(ctx, forming, ids.ethan, "invited", now);

  for (const [index, key] of KEYS.entries()) {
    const existing = await ctx.db
      .query("statuses")
      .withIndex("by_user", (q) => q.eq("userId", ids[key]))
      .unique();
    const hand = HANDS[key];
    if (!hand) {
      if (existing) await ctx.db.delete(existing._id);
      continue;
    }
    // Someone in a party is wherever the first of them is.
    const venue = VENUES[PARTY.includes(key) ? KEYS.indexOf(PARTY[0]) : (HAND_AT[key] ?? index)];
    const row = {
      userId: ids[key],
      mood: hand.mood,
      freeText: hand.text,
      ...roughArea(venue.lat, venue.lng),
      radiusMeters: 5_000,
      lastSeenAt: now,
      active: true,
      isDemo: true,
      openTo: hand.openTo ?? ("anyone" as const),
      when: hand.when,
      partyId: PARTY.includes(key) ? partyId : undefined,
    };
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("statuses", row);
  }
}

/** The party this demo person is in, or a new one with only them in it. */
async function setParty(
  ctx: MutationCtx,
  createdBy: Id<"users">,
  now: number,
): Promise<Id<"parties">> {
  const current = await partyOf(ctx, createdBy);
  if (current) return current._id;
  const partyId = await ctx.db.insert("parties", { createdBy, state: "forming", createdAt: now });
  await setPartyMember(ctx, partyId, createdBy, "in", now);
  return partyId;
}

async function setPartyMember(
  ctx: MutationCtx,
  partyId: Id<"parties">,
  userId: Id<"users">,
  state: "in" | "invited",
  now: number,
) {
  const existing = await ctx.db
    .query("partyMembers")
    .withIndex("by_party_and_user", (q) => q.eq("partyId", partyId).eq("userId", userId))
    .unique();
  if (!existing) await ctx.db.insert("partyMembers", { partyId, userId, state, createdAt: now });
  else if (existing.state !== "in") {
    await ctx.db.patch(existing._id, { state, createdAt: now, respondedAt: undefined });
  }
}

// ---------------------------------------------------------------------------
// Inside the Notions
// ---------------------------------------------------------------------------

async function seedInvites(ctx: MutationCtx, ids: Ids, notions: NotionIds, now: number) {
  for (const { notion, from, to, reason } of INVITES) {
    await setInvite(ctx, notions[notion], ids[from], ids[to], reason, now);
  }
}

/** A waiting invite. One that somebody else sent is left as it is. */
async function setInvite(
  ctx: MutationCtx,
  notionId: Id<"notions">,
  fromUserId: Id<"users">,
  toUserId: Id<"users">,
  reason: string | undefined,
  now: number,
) {
  if ((await memberIds(ctx, notionId)).includes(toUserId)) return;
  const existing = await ctx.db
    .query("notionInvites")
    .withIndex("by_notion_and_to_user", (q) => q.eq("notionId", notionId).eq("toUserId", toUserId))
    .unique();
  if (existing && existing.fromUserId !== fromUserId) return;
  const row = {
    notionId,
    fromUserId,
    toUserId,
    sentBy: "person" as const,
    reason,
    sponsored: false,
    state: "pending" as const,
    createdAt: now,
  };
  if (existing) await ctx.db.replace(existing._id, row);
  else await ctx.db.insert("notionInvites", row);
}

async function seedPlanning(ctx: MutationCtx, ids: Ids, notionId: Id<"notions">, now: number) {
  const demo = new Set(Object.values(ids));
  const steps = await ctx.db
    .query("tripItems")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  for (const [order, { label, time, venue }] of TRIP.entries()) {
    const { name: placeName, lat, lng } = VENUES[venue];
    const row = {
      notionId,
      order,
      label,
      timeLabel: time,
      addedBy: ids.maya,
      lat,
      lng,
      placeName,
    };
    const existing = steps.find((step) => step.label === label && demo.has(step.addedBy));
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("tripItems", row);
  }

  const votes = await ctx.db
    .query("votes")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  for (const { question, by, options } of VOTES) {
    const places = options.map(({ venue }) => VENUES[venue]);
    const row = {
      notionId,
      question,
      options: places.map(({ name }) => name),
      optionGeotags: places.map(({ name, lat, lng }) => ({ lat, lng, label: name })),
      createdBy: ids[by],
      createdAt: now,
    };
    const existing = votes.find((vote) => vote.question === question && demo.has(vote.createdBy));
    if (existing) await ctx.db.replace(existing._id, row);
    const voteId = existing?._id ?? (await ctx.db.insert("votes", row));
    for (const [optionIndex, { yes }] of options.entries()) {
      for (const key of yes) {
        const ballot = await ctx.db
          .query("voteBallots")
          .withIndex("by_vote_and_user", (q) => q.eq("voteId", voteId).eq("userId", ids[key]))
          .unique();
        if (ballot) await ctx.db.patch(ballot._id, { optionIndex });
        else await ctx.db.insert("voteBallots", { voteId, userId: ids[key], optionIndex });
      }
    }
  }
}

async function seedChat(ctx: MutationCtx, ids: Ids, notions: NotionIds, now: number) {
  for (const { notion, who, body } of CHAT) {
    const notionId = notions[notion];
    const messages = ctx.db
      .query("messages")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId));
    let said = false;
    for await (const message of messages) {
      if (message.userId === ids[who] && message.body === body) said = true;
      if (said) break;
    }
    if (!said) {
      await ctx.db.insert("messages", { notionId, userId: ids[who], body, createdAt: now });
    }
  }
}

// ---------------------------------------------------------------------------
// Supervision and Safehand
// ---------------------------------------------------------------------------

async function seedSafety(ctx: MutationCtx, ids: Ids, notionId: Id<"notions">, now: number) {
  await clearSafety(ctx, ids);

  const supervisionId = await addSupervision(ctx, {
    notionId,
    supervisedId: ids.ethan,
    supervisorId: ids.maya,
    late: false,
    now,
  });
  await ctx.db.patch(supervisionId, { shareLocation: true });
  const { lat, lng } = VENUES[6];
  await ctx.db.insert("supervisionLocations", {
    supervisionId,
    lat,
    lng,
    accuracyMeters: 20,
    recordedAt: now - 5 * MINUTE,
  });

  // On, and between two demo people. When its time comes it goes off like any other,
  // and the only ones told are demo people, who have no phones.
  const park = VENUES[2];
  await ctx.db.insert("safehands", {
    userId: ids.ava,
    contactId: ids.maya,
    contactState: "agreed",
    notionId,
    trigger: "area",
    area: { lat: park.lat, lng: park.lng, radiusMeters: AREA_RADII[1], label: "Home" },
    level: "distress",
    state: "armed",
    dueAt: now + LASTS,
    sendLocation: false,
    sendPlan: true,
    message: "I’m walking the coast trail on my own. My car is at the trailhead.",
    createdAt: now,
  });
}

/** Takes away the last run's supervisions and safehands, if only demo people are in them. */
async function clearSafety(ctx: MutationCtx, ids: Ids) {
  const demo = new Set(Object.values(ids));
  for (const userId of demo) {
    const supervisions = await ctx.db
      .query("supervisions")
      .withIndex("by_supervised_and_state", (q) => q.eq("supervisedId", userId))
      .collect();
    for (const row of supervisions) {
      if (demo.has(row.supervisorId)) await deleteSupervision(ctx, row._id);
    }

    const safehands = await ctx.db
      .query("safehands")
      .withIndex("by_user_and_state", (q) => q.eq("userId", userId))
      .collect();
    for (const row of safehands) if (demo.has(row.contactId)) await deleteSafehand(ctx, row._id);

    // Left behind by a demo safehand that went off since. A notice about a real
    // person has that person's id on it, and stays.
    const notices = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(200);
    for (const row of notices) {
      const isDemoOnly = row.fromUserId === undefined || demo.has(row.fromUserId);
      if (row.kind === "safehand" && isDemoOnly) await ctx.db.delete(row._id);
    }
  }
}

async function deleteSupervision(ctx: MutationCtx, supervisionId: Id<"supervisions">) {
  const children = [
    ...(await ctx.db
      .query("supervisionReports")
      .withIndex("by_supervision", (q) => q.eq("supervisionId", supervisionId))
      .collect()),
    ...(await ctx.db
      .query("supervisionMessages")
      .withIndex("by_supervision", (q) => q.eq("supervisionId", supervisionId))
      .collect()),
    ...(await ctx.db
      .query("supervisionLocations")
      .withIndex("by_supervision_and_recorded_at", (q) => q.eq("supervisionId", supervisionId))
      .collect()),
  ];
  for (const child of children) await ctx.db.delete(child._id);
  await ctx.db.delete(supervisionId);
}

async function deleteSafehand(ctx: MutationCtx, safehandId: Id<"safehands">) {
  const incidents = await ctx.db
    .query("safehandIncidents")
    .withIndex("by_safehand", (q) => q.eq("safehandId", safehandId))
    .collect();
  for (const incident of incidents) await ctx.db.delete(incident._id);
  await ctx.db.delete(safehandId);
}

/**
 * A supervision that is on, with reports. It has no `watch` (convex/supervision.ts),
 * whose job is to tell both people that it is over: it just ends with the plan.
 */
async function addSupervision(
  ctx: MutationCtx,
  args: {
    notionId: Id<"notions">;
    supervisedId: Id<"users">;
    supervisorId: Id<"users">;
    /** Leave one report late, as the supervisor would see it. */
    late: boolean;
    now: number;
  },
): Promise<Id<"supervisions">> {
  const { notionId, supervisedId, supervisorId, late, now } = args;
  const supervisionId = await ctx.db.insert("supervisions", {
    notionId,
    supervisedId,
    supervisorId,
    state: "active",
    shareLocation: false,
    createdAt: now - 3 * HOUR,
    startedAt: now - 2 * HOUR,
  });
  const steps = await ctx.db
    .query("tripItems")
    .withIndex("by_notion", (q) => q.eq("notionId", notionId))
    .collect();
  const step = (label: string) => steps.find((item) => item.label === label)?._id;
  const [coffee, lunch] = [step(TRIP[0].label), step(TRIP[1].label)];
  const add = (report: Omit<Doc<"supervisionReports">, "_id" | "_creationTime" | "supervisionId">) =>
    ctx.db.insert("supervisionReports", { supervisionId, ...report });
  await add({ kind: "arrived", state: "made", madeAt: now - 110 * MINUTE, tripItemId: coffee });
  await add({ kind: "moving_on", state: "made", madeAt: now - 50 * MINUTE, tripItemId: coffee });
  if (late) {
    await add({ kind: "arrived", state: "late", dueAt: now - 20 * MINUTE, tripItemId: lunch });
  } else {
    await add({ kind: "arrived", state: "made", madeAt: now - 25 * MINUTE, tripItemId: lunch });
  }
  await add({ kind: "home_safe", state: "due", dueAt: now + LASTS + HOUR });

  const say = (userId: Id<"users">, body: string, minutesAgo: number) =>
    ctx.db.insert("supervisionMessages", {
      supervisionId,
      userId,
      body,
      createdAt: now - minutesAgo * MINUTE,
    });
  await say(supervisedId, "Leaving the harbour now, lunch next.", 50);
  return supervisionId;
}

// ---------------------------------------------------------------------------
// Connecting one real account, only when asked to
// ---------------------------------------------------------------------------

const CONNECTED_FRIENDS: Key[] = ["maya", "ethan", "ava", "robin", "nina", "omar"];
/** Strangers who would like to be friends. */
const CONNECTED_REQUESTS: Key[] = ["sofia", "hana"];

/**
 * Lets one real account in on the demo: friends, a friend request, invites from a
 * friend and from a stranger, a party invite, a closed Notion they were in, someone
 * to supervise, and a friend who asks them to be a safehand contact. Its profile is
 * not touched, and nothing it already has with the demo people is taken away.
 */
async function connect(
  ctx: MutationCtx,
  email: string,
  ids: Ids,
  notions: NotionIds,
  now: number,
): Promise<string> {
  const matches = await ctx.db
    .query("users")
    .withIndex("email", (q) => q.eq("email", email.trim()))
    .take(2);
  const [me] = matches;
  // Throwing undoes the whole run, so nothing is half done.
  if (matches.length !== 1 || me.demoKey || me.isRobot) {
    throw new Error("There isn’t exactly one real account with that email. Nothing was changed.");
  }
  const allowed = async (key: Key) => !(await isBlocked(ctx, me._id, ids[key]));

  for (const key of CONNECTED_FRIENDS) {
    if (await allowed(key)) await setFriendship(ctx, ids[key], me._id, "accepted", now);
  }
  const circle = await loadCircle(ctx, me._id);
  const isFriend = (key: Key) => circle.friends.has(ids[key]);

  if (isFriend("ava")) {
    const partyId = await setParty(ctx, ids.ava, now);
    if (await mayJoin(ctx, circle, await partyMemberIds(ctx, partyId))) {
      await setPartyMember(ctx, partyId, me._id, "invited", now);
    }
    await connectSafety(ctx, me._id, ids.ava, notions["victoria-week"], now);
  }
  const invite = async (notion: NotionKey, from: Key, reason: string) => {
    if (!(await allowed(from))) return;
    if (!(await mayJoin(ctx, circle, await memberIds(ctx, notions[notion])))) return;
    await setInvite(ctx, notions[notion], ids[from], me._id, reason, now);
  };
  await invite("skate-and-hot-chocolate", "maya", "Robin wants an audience.");

  if (!isAdult(me)) {
    return (
      "Connected, with friends only. This account has no birth date or is under 18, so Rally " +
      "keeps it away from strangers. Add an adult birth date in its profile and run this again " +
      "to get the rest."
    );
  }

  await invite("market-snack-run", "leo", "We’re one short, and you seem fun.");
  await invite("town-centre-hoops", "nina", "We need one more to make teams.");
  await invite("bubble-tea-run", "theo", "One more and it’s on.");
  for (const key of CONNECTED_REQUESTS) {
    if ((await allowed(key)) && !(await friendshipBetween(ctx, ids[key], me._id))) {
      await setFriendship(ctx, ids[key], me._id, "pending", now);
    }
  }
  await setMember(ctx, notions["board-game-night"], me._id, {
    role: "member",
    checkIn: "arrived",
    at: now - 3 * DAY,
  });
  return "Connected.";
}

/** Ava is supervised by this account, and asks it to be her safehand contact. */
async function connectSafety(
  ctx: MutationCtx,
  accountId: Id<"users">,
  avaId: Id<"users">,
  notionId: Id<"notions">,
  now: number,
) {
  // Only what an earlier run made for this same account.
  const supervisions = await ctx.db
    .query("supervisions")
    .withIndex("by_supervised_and_state", (q) => q.eq("supervisedId", avaId))
    .collect();
  for (const row of supervisions) {
    if (row.supervisorId === accountId) await deleteSupervision(ctx, row._id);
  }
  const safehands = await ctx.db
    .query("safehands")
    .withIndex("by_user_and_state", (q) => q.eq("userId", avaId))
    .collect();
  for (const row of safehands) {
    if (row.contactId === accountId) await deleteSafehand(ctx, row._id);
  }

  await addSupervision(ctx, {
    notionId,
    supervisedId: avaId,
    supervisorId: accountId,
    late: true,
    now,
  });

  // Neither of these is on, so neither can ever go off and alert a real person.
  const common = {
    userId: avaId,
    contactId: accountId,
    trigger: "button" as const,
    sendLocation: false,
    sendPlan: false,
  };
  await ctx.db.insert("safehands", {
    ...common,
    contactState: "asked",
    level: "distress",
    state: "set_up",
    dueAt: 0,
    createdAt: now,
  });
  // One that went off yesterday and turned out fine, for the log.
  const message = "I’m out for a run. If you get this, call me first.";
  const wentOffAt = now - DAY;
  const safehandId = await ctx.db.insert("safehands", {
    ...common,
    contactState: "agreed",
    level: "alert",
    state: "safe",
    dueAt: wentOffAt,
    message,
    createdAt: wentOffAt - 2 * HOUR,
  });
  await ctx.db.insert("safehandIncidents", {
    safehandId,
    userId: avaId,
    contactId: accountId,
    level: "alert",
    message,
    setOffAt: wentOffAt,
    contactSeenAt: wentOffAt + 4 * MINUTE,
    resolvedAt: wentOffAt + 10 * MINUTE,
  });
}
