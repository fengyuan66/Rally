import { describe, expect, test } from "vitest";
import { internal, api } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { isUnder18, isValidBirthDate } from "../lib/age";
import { PLAN_REFUSAL } from "./access";
import {
  befriend,
  bornYearsAgo,
  makeNotion,
  namesIn,
  NEARBY,
  person,
  Person,
  raiseHand,
  setup,
  T,
} from "./test.setup";

describe("age", () => {
  test("becomes 18 on the birthday, once it has arrived everywhere", () => {
    const born = "2008-03-10";
    expect(isUnder18(born, Date.parse("2026-03-09T23:00:00Z"))).toBe(true);
    // Already the 10th in UTC, still the 9th somewhere.
    expect(isUnder18(born, Date.parse("2026-03-10T06:00:00Z"))).toBe(true);
    expect(isUnder18(born, Date.parse("2026-03-10T12:00:00Z"))).toBe(false);
  });

  test("a leap-day birthday counts from 1 March", () => {
    expect(isUnder18("2008-02-29", Date.parse("2026-02-28T20:00:00Z"))).toBe(true);
    expect(isUnder18("2008-02-29", Date.parse("2026-03-01T12:00:00Z"))).toBe(false);
  });

  test("no birth date, or nonsense, counts as under 18", () => {
    for (const date of [undefined, null, "", "soon", "1990-13-01", "1990-02-31", "1800-01-01"]) {
      expect(isUnder18(date)).toBe(true);
    }
    expect(isValidBirthDate("2999-01-01")).toBe(false);
  });
});

// The under-18 rule must hold at every way into a Notion. Each door gets a Notion
// that is ready to be entered, and tries to get `joiner` in.
type Door = {
  name: string;
  open: (owner: Person, joiner: Person) => Promise<Id<"notions">>;
  enter: (t: T, joiner: Person, notionId: Id<"notions">, owner: Person) => Promise<unknown>;
};

async function inviteCode(t: T, notionId: Id<"notions">) {
  return (await t.run((ctx) => ctx.db.get(notionId)))!.inviteCode!;
}

const DOORS: Door[] = [
  {
    name: "the map",
    open: (owner) => makeNotion(owner, { type: "public" }),
    enter: (_t, joiner, notionId) => joiner.mutation(api.notions.join, { notionId }),
  },
  {
    name: "the owner's approval",
    open: (owner) => makeNotion(owner, { type: "public", requiresApproval: true }),
    // The request is planted, as if made before the group changed.
    enter: async (t, joiner, notionId, owner) => {
      await t.run((ctx) =>
        ctx.db.insert("joinRequests", {
          notionId,
          userId: joiner.id,
          state: "pending",
          createdAt: Date.now(),
        }),
      );
      await owner.mutation(api.notions.approveJoinRequest, { notionId, userId: joiner.id });
    },
  },
  {
    name: "an invite",
    open: (owner) => makeNotion(owner),
    // Planted too, as if sent before the group changed.
    enter: async (t, joiner, notionId, owner) => {
      const inviteId = await t.run((ctx) =>
        ctx.db.insert("notionInvites", {
          notionId,
          fromUserId: owner.id,
          toUserId: joiner.id,
          sentBy: "person",
          sponsored: false,
          state: "pending",
          createdAt: Date.now(),
        }),
      );
      await joiner.mutation(api.invites.respond, { inviteId, yes: true });
    },
  },
  {
    name: "the invite link",
    open: (owner) => makeNotion(owner),
    enter: async (t, joiner, notionId) =>
      await joiner.mutation(api.notions.joinByInvite, { code: await inviteCode(t, notionId) }),
  },
  {
    name: "name and password",
    open: (owner) => makeNotion(owner, { joinPassword: "steamed" }),
    enter: (_t, joiner) =>
      joiner.mutation(api.notions.joinByName, { name: "Dumpling run", password: "steamed" }),
  },
];

describe.each(DOORS)("through $name", ({ open, enter }) => {
  test("an adult can join strangers", async () => {
    const t = setup();
    const [owner, joiner] = [await person(t, "Owner"), await person(t, "Joiner")];
    const notionId = await open(owner, joiner);
    await enter(t, joiner, notionId, owner);
    expect(await namesIn(t, notionId)).toEqual(["Joiner", "Owner"]);
  });

  test("someone under 18 cannot join a stranger", async () => {
    const t = setup();
    const owner = await person(t, "Owner");
    const joiner = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const notionId = await open(owner, joiner);
    await expect(enter(t, joiner, notionId, owner)).rejects.toThrow(PLAN_REFUSAL);
    expect(await namesIn(t, notionId)).toEqual(["Owner"]);
  });

  test("someone without a birth date cannot join a stranger, and is told why", async () => {
    const t = setup();
    const owner = await person(t, "Owner");
    const joiner = await person(t, "Unknown", { birthDate: null });
    const notionId = await open(owner, joiner);
    await expect(enter(t, joiner, notionId, owner)).rejects.toThrow(/added your birth date/);
    expect(await namesIn(t, notionId)).toEqual(["Owner"]);
  });

  test("someone under 18 can join when everyone in it is their friend", async () => {
    const t = setup();
    const owner = await person(t, "Owner");
    const joiner = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    await befriend(t, joiner, owner);
    const notionId = await open(owner, joiner);
    await enter(t, joiner, notionId, owner);
    expect(await namesIn(t, notionId)).toEqual(["Kid", "Owner"]);
  });

  test("one stranger among the friends is enough to refuse", async () => {
    const t = setup();
    const owner = await person(t, "Owner");
    const stranger = await person(t, "Stranger");
    const joiner = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    await befriend(t, joiner, owner);
    const notionId = await open(owner, joiner);
    await t.run((ctx) =>
      ctx.db.insert("members", { notionId, userId: stranger.id, role: "member", joinedAt: 0 }),
    );
    await expect(enter(t, joiner, notionId, owner)).rejects.toThrow(PLAN_REFUSAL);
  });

  test("a stranger cannot join once someone under 18 is in, and is not told why", async () => {
    const t = setup();
    const owner = await person(t, "Owner");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const joiner = await person(t, "Stranger");
    await befriend(t, kid, owner);
    const notionId = await open(owner, joiner);
    await t.run((ctx) =>
      ctx.db.insert("members", { notionId, userId: kid.id, role: "member", joinedAt: 0 }),
    );
    const message = await enter(t, joiner, notionId, owner).then(
      () => "joined",
      (cause: Error) => cause.message,
    );
    expect(message).toContain(PLAN_REFUSAL);
    expect(message).not.toMatch(/birth|18|Kid/i);
    expect(await namesIn(t, notionId)).toEqual(["Kid", "Owner"]);
  });

  test.each(["the joiner", "a member"])("nobody joins across a block made by %s", async (by) => {
    const t = setup();
    const owner = await person(t, "Owner");
    const joiner = await person(t, "Joiner");
    const notionId = await open(owner, joiner);
    const [blocker, blocked] = by === "the joiner" ? [joiner, owner] : [owner, joiner];
    await blocker.mutation(api.friends.block, { userId: blocked.id });
    await expect(enter(t, joiner, notionId, owner)).rejects.toThrow(PLAN_REFUSAL);
    expect(await namesIn(t, notionId)).toEqual(["Owner"]);
  });
});

describe("the map", () => {
  test("hides plans from people who could not join them", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const friend = await person(t, "Friend");
    const stranger = await person(t, "Stranger");
    await befriend(t, kid, friend);
    const kidsPlan = await makeNotion(kid, { type: "public" });
    const strangersPlan = await makeNotion(stranger, { type: "public" });

    const seenBy = async (who: Person) =>
      (await who.query(api.notions.open, NEARBY)).map((n) => n._id).sort();
    expect(await seenBy(stranger)).toEqual([strangersPlan]);
    expect(await seenBy(kid)).toEqual([kidsPlan]);
    expect(await seenBy(friend)).toEqual([kidsPlan, strangersPlan].sort());

    await friend.mutation(api.friends.block, { userId: stranger.id });
    expect(await seenBy(friend)).toEqual([kidsPlan]);
  });

  test("someone who may not join is not shown who is in it, or its map plan", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const stranger = await person(t, "Stranger");
    const notionId = await makeNotion(kid, { type: "public" });
    await kid.mutation(api.mapFeatures.addPin, { notionId, kind: "start", lat: 48.4, lng: -123.3 });
    const seen = await stranger.query(api.notions.get, { notionId });
    expect(seen).toMatchObject({ members: [], memberCount: 1, joinRefusal: PLAN_REFUSAL });
    expect((await stranger.query(api.mapFeatures.previewFeatures, { notionId })).pins).toEqual([]);
    expect((await kid.query(api.notions.get, { notionId }))!.members).toHaveLength(1);
    expect((await kid.query(api.mapFeatures.previewFeatures, { notionId })).pins).toHaveLength(1);
  });

  test("someone under 18 cannot even ask to join a stranger's plan", async () => {
    const t = setup();
    const owner = await person(t, "Owner");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const notionId = await makeNotion(owner, { type: "public", requiresApproval: true });
    await expect(kid.mutation(api.notions.join, { notionId })).rejects.toThrow(PLAN_REFUSAL);
    expect(await owner.query(api.notions.listJoinRequests, { notionId })).toEqual([]);
  });

  test("says when a plan has strangers in it, for the safety note", async () => {
    const t = setup();
    const owner = await person(t, "Owner");
    const friend = await person(t, "Friend");
    const stranger = await person(t, "Stranger");
    await befriend(t, owner, friend);
    const notionId = await makeNotion(owner, { type: "public" });
    const flag = async (who: Person) => [
      (await who.query(api.notions.open, NEARBY))[0].hasStrangers,
      (await who.query(api.notions.get, { notionId }))!.hasStrangers,
    ];
    expect(await flag(friend)).toEqual([false, false]);
    expect(await flag(stranger)).toEqual([true, true]);
  });
});

describe("raised hands", () => {
  async function sees(viewer: Person): Promise<string[]> {
    const shown = await viewer.query(api.statuses.nearby, NEARBY);
    return shown.map((row) => row.user!.name).sort();
  }

  test("are shown to whoever they are open to", async () => {
    const t = setup();
    const friend = await person(t, "Friend");
    const stranger = await person(t, "Stranger");
    const hands = {
      Anyone: undefined,
      Friends: "friends",
      Strangers: "strangers",
      Custom: "custom",
    } as const;
    for (const [name, openTo] of Object.entries(hands)) {
      const who = await person(t, name);
      await befriend(t, who, friend);
      await raiseHand(t, who, {
        openTo,
        openToUserIds: openTo === "custom" ? [stranger.id] : undefined,
      });
    }
    expect(await sees(friend)).toEqual(["Anyone", "Friends"]);
    expect(await sees(stranger)).toEqual(["Anyone", "Custom", "Strangers"]);
  });

  test("never pass between strangers when one is under 18, whatever was chosen", async () => {
    const t = setup();
    const adult = await person(t, "Adult");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(17) });
    const unknown = await person(t, "Unknown", { birthDate: null });
    const friend = await person(t, "Friend");
    await befriend(t, friend, kid);
    await raiseHand(t, adult);
    await raiseHand(t, kid, { openTo: "custom", openToUserIds: [adult.id, friend.id] });
    await raiseHand(t, unknown, { openTo: "strangers" });
    expect(await sees(adult)).toEqual([]);
    expect(await sees(kid)).toEqual([]);
    expect(await sees(unknown)).toEqual([]);
    expect(await sees(friend)).toEqual(["Adult", "Kid"]);
  });

  test("are hidden across a block, and once they are down", async () => {
    const t = setup();
    const viewer = await person(t, "Viewer");
    const blocked = await person(t, "Blocked");
    await raiseHand(t, blocked);
    await raiseHand(t, viewer);
    await raiseHand(t, await person(t, "Expired"), { expiresAt: Date.now() - 1 });
    await raiseHand(t, await person(t, "Stale"), { lastSeenAt: Date.now() - 31 * 60_000 });
    await raiseHand(t, await person(t, "Tonight"), {
      lastSeenAt: Date.now() - 31 * 60_000,
      expiresAt: Date.now() + 60_000,
    });
    expect(await sees(viewer)).toEqual(["Blocked", "Tonight"]);
    await viewer.mutation(api.friends.block, { userId: blocked.id });
    expect(await sees(viewer)).toEqual(["Tonight"]);
    expect(await sees(blocked)).toEqual(["Tonight"]);
  });

  test("do not reveal who they are open to", async () => {
    const t = setup();
    const viewer = await person(t, "Viewer");
    await raiseHand(t, await person(t, "Picky"), {
      openTo: "custom",
      openToUserIds: [viewer.id],
    });
    const [row] = await viewer.query(api.statuses.nearby, NEARBY);
    expect(row.status).not.toHaveProperty("openTo");
    expect(row.status).not.toHaveProperty("openToUserIds");
  });
});

describe("robots putting people together", () => {
  const match = (t: T, ...people: Person[]) =>
    t.query(internal.access.checkMatch, { userIds: people.map((p) => p.id) });

  test("need every hand up and open to every other person", async () => {
    const t = setup();
    const a = await person(t, "A");
    const b = await person(t, "B");
    const c = await person(t, "C", {});
    await befriend(t, b, c);
    await raiseHand(t, a);
    await raiseHand(t, b, { openTo: "friends" });
    expect(await match(t, b, c)).toBe(false); // C has no hand up
    await raiseHand(t, c);
    expect(await match(t, b, c)).toBe(true);
    expect(await match(t, a, c)).toBe(true);
    // B is friends only, so one stranger in the group rules it out.
    expect(await match(t, a, b, c)).toBe(false);
  });

  test("never match people under 18 with strangers, or across a block", async () => {
    const t = setup();
    const a = await person(t, "A");
    const b = await person(t, "B");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(16) });
    for (const who of [a, b, kid]) await raiseHand(t, who);
    expect(await match(t, a, b)).toBe(true);
    expect(await match(t, a, kid)).toBe(false);
    await b.mutation(api.friends.block, { userId: a.id });
    expect(await match(t, a, b)).toBe(false);
  });

  test("friends in one party can be open to strangers only", async () => {
    const t = setup();
    const [a, b, stranger] = [await person(t, "A"), await person(t, "B"), await person(t, "S")];
    await befriend(t, a, b);
    const partyId = await t.run((ctx) =>
      ctx.db.insert("parties", { createdBy: a.id, state: "active", createdAt: 0 }),
    );
    await raiseHand(t, a, { openTo: "strangers", partyId });
    await raiseHand(t, b, { openTo: "strangers", partyId });
    await raiseHand(t, stranger);
    expect(await match(t, a, b, stranger)).toBe(true);
  });
});
