import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { Id, TableNames } from "./_generated/dataModel";
import schema from "./schema";
import {
  befriend,
  bornYearsAgo,
  makeNotion,
  NEARBY,
  person,
  Person,
  raiseHand,
  setup,
  T,
} from "./test.setup";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-06-27T02:00:00Z") }));
afterEach(() => void vi.useRealTimers());

const EMAIL = "someone@example.com";
const seed = (t: T, connectEmail?: string) =>
  t.mutation(internal.seed.seedVictoria, connectEmail === undefined ? {} : { connectEmail });

const TABLES = Object.keys(schema.tables) as TableNames[];

/** Every row in the database, by table. */
async function everything(t: T) {
  return await t.run(async (ctx) => {
    const rows: Record<string, { _id: string }[]> = {};
    for (const table of TABLES) rows[table] = await ctx.db.query(table).collect();
    return rows;
  });
}
const sizes = (rows: Awaited<ReturnType<typeof everything>>) =>
  Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.length]));

/** Every row that is, or mentions, one of these people. */
const about = (rows: Awaited<ReturnType<typeof everything>>, ...who: Person[]) =>
  Object.values(rows)
    .flat()
    .filter((row) => who.some(({ id }) => JSON.stringify(row).includes(id)));

const scheduled = (t: T) =>
  t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());

async function demoId(t: T, key: string): Promise<Id<"users">> {
  return await t.run(
    async (ctx) =>
      (await ctx.db
        .query("users")
        .withIndex("by_demo_key", (q) => q.eq("demoKey", key))
        .unique())!._id,
  );
}
async function demoNotion(t: T, key: string): Promise<Id<"notions">> {
  return await t.run(
    async (ctx) =>
      (await ctx.db
        .query("notions")
        .withIndex("by_demo_key", (q) => q.eq("demoKey", key))
        .unique())!._id,
  );
}
/** Acts as a demo person, which nobody can do in the real app. */
async function actAs(t: T, key: string): Promise<Person> {
  const id = await demoId(t, key);
  return Object.assign(t.withIdentity({ subject: `${id}|session` }), { id, name: key });
}

const handsSeenBy = async (who: Person) => {
  const { groups } = await who.query(api.lobby.around, NEARBY);
  return groups.map((g) => [g.people.map((p) => p.name).sort().join(" + "), g.when]).sort();
};

describe("the ordinary run", () => {
  test("marks every made-up plan as a test", async () => {
    const t = setup();
    await seed(t);
    const { notions } = await everything(t);
    expect(notions).toHaveLength(9);
    for (const notion of notions) expect(notion).toHaveProperty("title", expect.stringMatching(/^\[TEST\] \S/));
  });

  test("twice leaves the same rows with the same ids, and nothing extra", async () => {
    const t = setup();
    expect(await seed(t)).toMatchObject({ users: 15, connected: null });
    const first = await everything(t);
    vi.advanceTimersByTime(3 * HOUR);
    await seed(t);
    const second = await everything(t);
    expect(sizes(second)).toEqual(sizes(first));
    const kept = ["users", "notions", "members", "friendships", "votes", "tripItems", "parties"];
    for (const table of kept) {
      expect(second[table].map((r) => r._id)).toEqual(first[table].map((r) => r._id));
    }
  });

  test("tells nobody anything and schedules nothing", async () => {
    const t = setup();
    await person(t, "Real", { email: EMAIL });
    await seed(t);
    await seed(t);
    await seed(t, EMAIL);
    await seed(t, EMAIL);
    expect((await everything(t)).notifications).toEqual([]);
    expect(await scheduled(t)).toEqual([]);
  });

  test("shows a stranger raised hands of every kind they may see", async () => {
    const t = setup();
    const real = await person(t, "Real");
    await seed(t);
    const expected = [
      ["Jonah", "now"],
      ["Leo + Marcus", "weekend"],
      ["Maya", "now"],
      ["Priya", "weekend"],
      ["Sofia", "tonight"],
    ];
    // Not Ethan, who is up for friends only, and not Robin, who is under 18.
    expect(await handsSeenBy(real)).toEqual(expected);
    vi.advanceTimersByTime(HOUR);
    expect(await handsSeenBy(real)).toEqual(expected);
    vi.advanceTimersByTime(4 * DAY);
    expect(await handsSeenBy(real)).toEqual(expected);
  });

  test("has a plan gathering yeses, which one more confirms, and one under way", async () => {
    const t = setup();
    const real = await person(t, "Real");
    await seed(t);
    vi.advanceTimersByTime(HOUR);
    const gathering = await demoNotion(t, "market-snack-run");
    const planState = async () =>
      (await real.query(api.notions.get, { notionId: gathering }))!.notion.planState;
    expect(await planState()).toBe("gathering");
    await real.mutation(api.notions.join, { notionId: gathering });
    expect(await planState()).toBe("confirmed");
    // They are still in it after another run, so it is still on.
    await seed(t);
    expect(await planState()).toBe("confirmed");

    const notionId = await demoNotion(t, "victoria-week");
    await real.mutation(api.notions.join, { notionId });
    const stops = await real.query(api.tripPlanner.list, { notionId });
    expect(stops.length).toBeGreaterThan(3);
    expect(stops.every((stop) => stop.lat !== undefined)).toBe(true);
    const votes = await real.query(api.votes.listForNotion, { notionId });
    const results = await real.query(api.votes.results, { voteId: votes[0]._id });
    expect(results).toMatchObject({ counts: [2, 1, 0], totalBallots: 3 });
    expect(results!.optionGeotags).toHaveLength(3);
  });

  test("has a stranger's invite with the safety note, a request, and a plan for Afterwards", async () => {
    const t = setup();
    await seed(t);
    const maya = await actAs(t, "maya");
    expect(await maya.query(api.invites.mine, {})).toMatchObject([
      { from: { name: "Sofia" }, safetyNote: true, refusal: null },
    ]);
    const ethan = await actAs(t, "ethan");
    expect(await ethan.query(api.invites.mine, {})).toMatchObject([
      { from: { name: "Maya" }, safetyNote: false, refusal: null },
    ]);
    expect((await ethan.query(api.parties.mine, {})).invites).toHaveLength(1);
    expect((await maya.query(api.friends.list, {})).received).toMatchObject([{ name: "Jonah" }]);

    const notionId = await demoNotion(t, "board-game-night");
    const after = await maya.query(api.afterwards.group, { notionId });
    expect(after!.people.map((p) => [p.user.name, p.relation, p.cameAlong])).toEqual([
      ["Jonah", "received", true],
      ["Leo", "none", true],
      ["Marcus", "none", false],
      ["Sofia", "none", true],
    ]);
  });

  test("keeps someone under 18 to their friends", async () => {
    const t = setup();
    await seed(t);
    const [robin, leo] = [await actAs(t, "robin"), await actAs(t, "leo")];
    expect(await handsSeenBy(robin)).toEqual([["Maya", "now"]]);
    expect((await handsSeenBy(leo)).flat()).not.toContain("Robin");
    const notionId = await demoNotion(t, "skate-and-hot-chocolate");
    expect(await leo.query(api.notions.get, { notionId })).toBeNull();
  });

  test("has supervision that is on, and still is after another run and days later", async () => {
    const t = setup();
    await seed(t);
    const maya = await actAs(t, "maya");
    const following = () => maya.query(api.supervision.following, {});
    expect(await following()).toMatchObject([{ name: "Ethan", state: "active", late: false }]);
    vi.advanceTimersByTime(HOUR);
    await seed(t);
    vi.advanceTimersByTime(5 * DAY);
    const [row] = await following();
    expect(row).toMatchObject({ name: "Ethan", state: "active" });
    const view = await maya.query(api.supervision.get, { supervisionId: row._id });
    expect(view!.reports.map((r) => [r.kind, r.stopName])).toEqual([
      ["arrived", "Coffee by the water"],
      ["moving_on", "Coffee by the water"],
      ["arrived", "Lunch in Chinatown"],
      ["home_safe", null],
    ]);
    expect(await maya.query(api.supervision.location, { supervisionId: row._id })).not.toBeNull();
  });

  test("a demo safehand that goes off tells only demo people, and the next run clears it", async () => {
    const t = setup();
    const real = await person(t, "Real", { email: EMAIL });
    await seed(t, EMAIL);
    const before = await everything(t);
    vi.advanceTimersByTime(8 * DAY);
    for (let i = 0; i < 2; i++) {
      await t.mutation(internal.safehand.sweep, {});
      vi.advanceTimersByTime(10 * MINUTE);
      await t.finishInProgressScheduledFunctions();
    }
    const after = await everything(t);
    expect(after.safehandIncidents.length).toBe(before.safehandIncidents.length + 1);
    expect(after.notifications.length).toBeGreaterThan(0);
    expect(about({ n: after.notifications }, real)).toEqual([]);
    await seed(t);
    expect(sizes(await everything(t))).toEqual(sizes(before));
  });
});

describe("real accounts", () => {
  /** Two real people with a life of their own, and one of them deep in the demo. */
  async function busyPeople(t: T) {
    await seed(t);
    const real = await person(t, "Real", { email: EMAIL });
    const other = await person(t, "Other", { email: "other@example.com" });
    await befriend(t, real, other);
    const [maya, leo, ava] = [await actAs(t, "maya"), await actAs(t, "leo"), await actAs(t, "ava")];

    // Their own things.
    const own = await makeNotion(real, { type: "public", invite: [other], title: "Our own plan" });
    await raiseHand(t, real, { freeText: "mine" });
    await real.mutation(api.parties.invite, { userIds: [other.id] });
    await real.mutation(api.safehand.create, {
      contactId: other.id,
      trigger: "button",
      level: "alert",
      sendLocation: false,
      sendPlan: false,
      notionId: own,
    });
    await real.mutation(api.supervision.ask, { notionId: own, supervisorId: other.id });

    // And what they did with the demo people.
    await real.mutation(api.invites.send, { notionId: own, toUserIds: [maya.id, leo.id] });
    await ava.mutation(api.friends.makeCode, {});
    const code = (await ava.query(api.friends.myCode, {}))!;
    await real.mutation(api.friends.requestByCode, { code });
    await other.mutation(api.friends.block, { userId: leo.id });

    const week = await demoNotion(t, "victoria-week");
    await real.mutation(api.notions.join, { notionId: week });
    await real.mutation(api.messages.send, { notionId: week, body: "Hello!" });
    await real.mutation(api.tripPlanner.addItem, { notionId: week, label: "Mine", timeLabel: "" });
    const [vote] = await real.query(api.votes.listForNotion, { notionId: week });
    await real.mutation(api.votes.castBallot, { voteId: vote._id, optionIndex: 2 });
    await real.mutation(api.votes.createVote, {
      notionId: week,
      question: "Mine?",
      options: ["Yes", "No"],
    });
    // Someone who is not invited yet is invited by a real person.
    await real.mutation(api.invites.send, { notionId: week, toUserIds: [leo.id] });
    await real.mutation(api.checkins.declineLocation, { notionId: week });
    const games = await demoNotion(t, "board-game-night");
    await t.run((ctx) =>
      ctx.db.insert("members", { notionId: games, userId: real.id, role: "member", joinedAt: 0 }),
    );
    await real.mutation(api.reviews.submit, {
      notionId: games,
      subjectId: maya.id,
      rating: 5,
      comment: "Great",
      showedUp: true,
    });
    return { real, other, week, vote: vote._id };
  }

  test("keep every row they have, unchanged, through two more runs", async () => {
    const t = setup();
    const { real, other, week, vote } = await busyPeople(t);
    const before = about(await everything(t), real, other);
    expect(before.length).toBeGreaterThan(25);
    const jobs = (await scheduled(t)).length;

    vi.advanceTimersByTime(MINUTE);
    await seed(t);
    await seed(t);
    expect(about(await everything(t), real, other)).toEqual(before);
    expect(await scheduled(t)).toHaveLength(jobs);
    // Their ballot still counts, because the vote is still the same one.
    expect(await real.query(api.votes.results, { voteId: vote })).toMatchObject({
      counts: [2, 1, 1],
      myOptionIndex: 2,
    });
    expect((await real.query(api.notions.get, { notionId: week }))!.memberCount).toBe(5);
  });

  test("are not touched when another account is connected", async () => {
    const t = setup();
    const { real, other } = await busyPeople(t);
    const third = await person(t, "Third", { email: "third@example.com" });
    const before = about(await everything(t), real, other);
    await seed(t, "third@example.com");
    expect(about(await everything(t), real, other)).toEqual(before);
    expect((await third.query(api.friends.list, {})).friends).toHaveLength(6);
  });

  test("a real person under 18 in a demo plan is not joined by strangers", async () => {
    const t = setup();
    await seed(t);
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const [notionId, mayaId] = [await demoNotion(t, "victoria-week"), await demoId(t, "maya")];
    // As an older demo might have left it: only Maya in the plan, who is their friend.
    await t.run(async (ctx) => {
      for (const table of ["members", "checkIns"] as const) {
        const rows = await ctx.db
          .query(table)
          .withIndex("by_notion", (q) => q.eq("notionId", notionId))
          .collect();
        for (const row of rows) if (row.userId !== mayaId) await ctx.db.delete(row._id);
      }
      await ctx.db.insert("friendships", {
        fromUserId: kid.id,
        toUserId: mayaId,
        state: "accepted",
        createdAt: 0,
      });
    });
    await kid.mutation(api.notions.join, { notionId });
    await seed(t);
    expect((await kid.query(api.notions.get, { notionId }))!.members).toHaveLength(2);
  });
});

describe("connecting one account", () => {
  test("lets it see every feature", async () => {
    const t = setup();
    const real = await person(t, "Real", { email: EMAIL });
    const profile = await t.run((ctx) => ctx.db.get(real.id));
    expect(await seed(t, EMAIL)).toMatchObject({ connected: "Connected." });
    vi.advanceTimersByTime(HOUR);

    const friends = await real.query(api.friends.list, {});
    expect(friends.friends.map((f) => f.name)).toEqual([
      "Ava",
      "Ethan",
      "Maya",
      "Nina",
      "Omar",
      "Robin",
    ]);
    expect(friends.received.map((f) => f.name).sort()).toEqual(["Hana", "Sofia"]);
    const seen = (await handsSeenBy(real)).map(([name]) => name);
    expect(seen).toEqual(["Ethan", "Jonah", "Leo + Marcus", "Maya", "Priya", "Robin", "Sofia"]);

    const invites = await real.query(api.invites.mine, {});
    expect(invites.map((i) => [i.from!.name, i.safetyNote, i.refusal]).sort()).toEqual([
      ["Leo", true, null],
      ["Maya", false, null],
      ["Nina", false, null],
      ["Theo", true, null],
    ]);
    const coquitlam = { ...NEARBY, lat: 49.2857, lng: -122.7906 };
    const { groups } = await real.query(api.lobby.around, coquitlam);
    const there = groups.flatMap((g) => g.people.map((p) => p.name)).sort();
    expect(there).toEqual(["Felix", "Grace", "Hana", "Nina", "Omar", "Theo"]);
    expect((await real.query(api.parties.mine, {})).invites).toMatchObject([
      { people: [{ name: "Ava" }] },
    ]);
    const notionId = await demoNotion(t, "board-game-night");
    const after = await real.query(api.afterwards.group, { notionId });
    expect(after).toMatchObject({ iCameAlong: true });
    expect(after!.people.map((p) => [p.user.name, p.relation])).toEqual([
      ["Jonah", "none"],
      ["Leo", "none"],
      ["Marcus", "none"],
      ["Maya", "friends"],
      ["Sofia", "received"],
    ]);
    expect(await real.query(api.supervision.following, {})).toMatchObject([
      { name: "Ava", state: "active", late: true },
    ]);
    expect(await real.query(api.safehand.forContact, {})).toMatchObject([
      { agreed: false, isOn: false },
      { agreed: true, isOn: false },
    ]);
    expect(await real.query(api.safehand.log, {})).toHaveLength(1);
    // Nothing is waiting to be shown as an emergency.
    expect(await real.query(api.safehand.attention, {})).toEqual({ asking: [], unseen: [] });
    // The account itself is as it was.
    expect(await t.run((ctx) => ctx.db.get(real.id))).toEqual(profile);
  });

  test("again changes nothing it said yes to, and an ordinary run leaves it all alone", async () => {
    const t = setup();
    const real = await person(t, "Real", { email: EMAIL });
    await seed(t, EMAIL);
    for (const { _id } of await real.query(api.invites.mine, {})) {
      await real.mutation(api.invites.respond, { inviteId: _id, yes: true });
    }
    const [{ partyId }] = (await real.query(api.parties.mine, {})).invites;
    await real.mutation(api.parties.respond, { partyId, yes: true });
    await real.mutation(api.friends.accept, { userId: await demoId(t, "sofia") });

    const size = sizes(await everything(t));
    const before = about(await everything(t), real);
    vi.advanceTimersByTime(HOUR);
    await seed(t);
    expect(about(await everything(t), real)).toEqual(before);
    expect(await real.query(api.supervision.following, {})).toMatchObject([{ state: "active" }]);

    await seed(t, EMAIL);
    expect(sizes(await everything(t))).toEqual(size);
    expect((await real.query(api.friends.list, {})).friends).toHaveLength(7);
    expect((await real.query(api.parties.mine, {})).party!.people).toHaveLength(2);
    expect(await real.query(api.supervision.following, {})).toMatchObject([{ state: "active" }]);
  });

  test.each([
    ["no birth date", null],
    ["a birth date under 18", bornYearsAgo(15)],
  ])("with %s, only friends come near it", async (_, birthDate) => {
    const t = setup();
    const real = await person(t, "Real", { email: EMAIL, birthDate });
    expect((await seed(t, EMAIL)).connected).toContain("friends only");
    const friends = await real.query(api.friends.list, {});
    expect(friends).toMatchObject({ received: [], sent: [] });
    expect((await real.query(api.invites.mine, {})).map((i) => i.from!.name)).toEqual(["Maya"]);
    expect((await real.query(api.notions.mine, {})).length).toBe(0);
  });

  test("respects a block", async () => {
    const t = setup();
    await seed(t);
    const real = await person(t, "Real", { email: EMAIL });
    for (const key of ["ava", "leo"]) {
      await real.mutation(api.friends.block, { userId: await demoId(t, key) });
    }
    await seed(t, EMAIL);
    const friends = (await real.query(api.friends.list, {})).friends.map((f) => f.name);
    expect(friends).toEqual(["Ethan", "Maya", "Nina", "Omar", "Robin"]);
    // Ava is in the skating plan, and Leo in the other two. The rest are in Coquitlam.
    const invites = await real.query(api.invites.mine, {});
    expect(invites.map((i) => i.from!.name).sort()).toEqual(["Nina", "Theo"]);
    expect(await real.query(api.notions.mine, {})).toEqual([]);
    expect(await real.query(api.supervision.following, {})).toEqual([]);
  });

  test("an email that is not exactly one real account changes nothing", async () => {
    const t = setup();
    await expect(seed(t, EMAIL)).rejects.toThrow("Nothing was changed");
    await person(t, "One", { email: EMAIL });
    await person(t, "Two", { email: EMAIL });
    await expect(seed(t, EMAIL)).rejects.toThrow("Nothing was changed");
    expect((await everything(t)).notions).toEqual([]);
  });
});
