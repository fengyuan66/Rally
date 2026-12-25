import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { PARTY_REFUSAL } from "./parties";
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

const HOUR = 60 * 60_000;
beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-06-27T02:00:00Z") }));
afterEach(() => void vi.useRealTimers());

type RaiseArgs = (typeof api.statuses.raise)["_args"];
const raise = (who: Person, options: Partial<RaiseArgs> = {}) =>
  who.mutation(api.statuses.raise, {
    openTo: "anyone",
    when: "tonight",
    timeZone: "America/Vancouver",
    mood: "food",
    freeText: "",
    ...NEARBY,
    ...options,
  });

const ask = async (from: Person, ...to: Person[]) =>
  (await from.mutation(api.parties.invite, { userIds: to.map((p) => p.id) })).map((r) => r.outcome);

/** Says yes or no to the first party invite someone has. */
async function answer(who: Person, yes = true) {
  const { invites } = await who.query(api.parties.mine, {});
  await who.mutation(api.parties.respond, { partyId: invites[0].partyId, yes });
}

async function formParty(t: T, leader: Person, ...friends: Person[]) {
  for (const friend of friends) await befriend(t, leader, friend);
  expect(await ask(leader, ...friends)).toEqual(friends.map(() => "sent"));
  for (const friend of friends) await answer(friend);
}

async function groupsSeenBy(viewer: Person) {
  const { groups } = await viewer.query(api.lobby.around, NEARBY);
  return groups;
}
const sees = async (viewer: Person) =>
  (await groupsSeenBy(viewer)).map((g) => g.people.map((p) => p.name).sort().join(" + ")).sort();

const partyNames = async (who: Person) => {
  const { party } = await who.query(api.parties.mine, {});
  return party?.people.map((p) => p.name).sort() ?? null;
};

describe("forming a party", () => {
  test("friends are asked, agree, and one hand covers everyone", async () => {
    const t = setup();
    const [ana, ben, stranger] = [
      await person(t, "Ana"),
      await person(t, "Ben"),
      await person(t, "Stranger"),
    ];
    await befriend(t, ana, ben);
    expect(await ask(ana, ben)).toEqual(["sent"]);
    await raise(ana, { freeText: "karaoke" });
    // Asked is not in: nobody sees Ben yet.
    expect(await sees(stranger)).toEqual(["Ana"]);
    await answer(ben);
    // Ben agreed, so the hand that was already up is his too.
    expect(await sees(stranger)).toEqual(["Ana + Ben"]);
    expect(await groupsSeenBy(stranger)).toMatchObject([{ freeText: "karaoke", when: "tonight" }]);

    // Either of them can change or lower it, for both.
    await raise(ben, { mood: "active" });
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({ up: true, mood: "active" });
    await ben.mutation(api.statuses.lower, {});
    expect(await sees(stranger)).toEqual([]);
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({ up: false });
  });

  test("the others are told when their hand goes up", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await formParty(t, ana, ben);
    await raise(ana, { openTo: "friends" });
    await raise(ana, { openTo: "friends", mood: "active" }); // Not worth telling.
    await raise(ana, { openTo: "anyone" }); // Worth telling.
    const told = await ben.query(api.notifications.list, {});
    expect(told.map((n) => n.text)).toEqual([
      "Ana raised your party’s hand for tonight. It’s open to anyone.",
      "Ana raised your party’s hand for tonight. It’s open to friends only.",
      "Ana wants you in their party in the Lobby.",
    ]);
  });

  test("only friends can be asked, and nobody twice after a no", async () => {
    const t = setup();
    const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
    await befriend(t, ana, ben);
    await befriend(t, ana, cat);
    const stranger = await person(t, "Stranger");
    expect(await ask(ana, stranger, ana, ben, cat)).toEqual(["not_allowed", "already_in", "sent", "sent"]);
    await answer(ben, false);
    expect(await ask(ana, ben, cat)).toEqual(["already_invited", "already_invited"]);
    await answer(cat);
    expect(await partyNames(ana)).toEqual(["Ana", "Cat"]);
  });

  test("you are in one party at a time, and a party of one ends", async () => {
    const t = setup();
    const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
    await formParty(t, ana, ben);
    await raise(ana);
    await formParty(t, cat, ben);
    expect(await partyNames(ben)).toEqual(["Ben", "Cat"]);
    expect(await partyNames(ana)).toBeNull();
    // Ana is still up, on her own. Ben's hand was the party's, so his came down.
    expect(await sees(cat)).toEqual(["Ana"]);
  });

  test("an old party cannot raise anybody's hand", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await formParty(t, ana, ben);
    await raise(ana, { when: "weekend" });
    const pass = async (hours: number) => {
      vi.advanceTimersByTime(hours * HOUR);
      await t.finishInProgressScheduledFunctions();
    };
    await pass(25);
    expect(await partyNames(ana)).toEqual(["Ana", "Ben"]); // Still up for the weekend.
    await pass(48);
    expect(await partyNames(ana)).toBeNull();
    await raise(ana);
    expect(await ben.query(api.statuses.mine, {})).toMatchObject({ up: false });
  });
});

describe("the rules hold for everyone in a party", () => {
  test("someone under 18 in it hides it from strangers, and from half-strangers", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const [ana, both, onlyAnas, stranger] = [
      await person(t, "Ana"),
      await person(t, "Both"),
      await person(t, "OnlyAnas"),
      await person(t, "Stranger"),
    ];
    await formParty(t, ana, kid);
    await befriend(t, ana, both);
    await befriend(t, kid, both);
    await befriend(t, ana, onlyAnas);
    await raise(ana);
    expect(await sees(both)).toEqual(["Ana + Kid"]);
    expect(await sees(onlyAnas)).toEqual([]);
    expect(await sees(stranger)).toEqual([]);
    expect(await stranger.query(api.statuses.nearby, NEARBY)).toEqual([]);
  });

  test("a stranger to someone under 18 cannot be brought into their party", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const [ana, cat] = [await person(t, "Ana"), await person(t, "Cat")];
    await befriend(t, ana, cat);
    // Cat is asked first, and only then is the kid in it.
    await ask(ana, cat);
    await befriend(t, ana, kid);
    const partyId = (await cat.query(api.parties.mine, {})).invites[0].partyId;
    expect(await ask(ana, kid)).toEqual(["sent"]);
    await answer(kid);
    expect((await cat.query(api.parties.mine, {})).invites).toEqual([]);
    await expect(cat.mutation(api.parties.respond, { partyId, yes: true })).rejects.toThrow(
      PARTY_REFUSAL,
    );
    expect(await ask(ana, await friendOf(t, ana, "Dan"))).toEqual(["not_allowed"]);
  });

  test("a block by anyone in it hides it, both ways", async () => {
    const t = setup();
    const [ana, ben, x, y] = [
      await person(t, "Ana"),
      await person(t, "Ben"),
      await person(t, "X"),
      await person(t, "Y"),
    ];
    await formParty(t, ana, ben);
    await raise(ana);
    await ben.mutation(api.friends.block, { userId: x.id });
    await y.mutation(api.friends.block, { userId: ben.id });
    expect(await sees(x)).toEqual([]);
    expect(await sees(y)).toEqual([]);
    // Still true while Ben, who is in the party, has a plan and his hand down.
    const planner = await person(t, "Planner");
    const notionId = await makeNotion(planner, { type: "public" });
    await ben.mutation(api.notions.join, { notionId });
    expect(await sees(planner)).toEqual(["Ana"]);
    expect(await sees(x)).toEqual([]);
  });

  test("blocking someone in your party takes you out of it", async () => {
    const t = setup();
    const [ana, ben, cat, stranger] = [
      await person(t, "Ana"),
      await person(t, "Ben"),
      await person(t, "Cat"),
      await person(t, "Stranger"),
    ];
    await formParty(t, ana, ben, cat);
    await raise(ana);
    await ben.mutation(api.friends.block, { userId: ana.id });
    expect(await partyNames(ben)).toBeNull();
    expect(await sees(stranger)).toEqual(["Ana + Cat"]);
  });

  test("friends only means friends of all of them, strangers only strangers to all", async () => {
    const t = setup();
    const [ana, ben, half, whole, stranger] = [
      await person(t, "Ana"),
      await person(t, "Ben"),
      await person(t, "Half"),
      await person(t, "Whole"),
      await person(t, "Stranger"),
    ];
    await formParty(t, ana, ben);
    await befriend(t, ana, half);
    await befriend(t, ana, whole);
    await befriend(t, ben, whole);
    const seen = async () => [await sees(whole), await sees(half), await sees(stranger)];
    const group = ["Ana + Ben"];
    await raise(ana, { openTo: "friends" });
    expect(await seen()).toEqual([group, [], []]);
    await raise(ana, { openTo: "strangers" });
    expect(await seen()).toEqual([[], [], group]);
    await raise(ana, { openTo: "custom", openToUserIds: [half.id] });
    expect(await seen()).toEqual([[], group, []]);
  });
});

describe("inviting a party", () => {
  test("everyone in it is asked, and each answers for themselves", async () => {
    const t = setup();
    const [ana, ben, zed] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Zed")];
    await formParty(t, ana, ben);
    await raise(ana);
    const [{ partyId }] = await groupsSeenBy(zed);
    const notionId = await makeNotion(zed);
    const sent = await zed.mutation(api.lobby.invite, { notionId, userIds: [], partyIds: [partyId!] });
    expect(sent.map((r) => r.outcome)).toEqual(["sent", "sent"]);

    const [invite] = await ana.query(api.invites.mine, {});
    await ana.mutation(api.invites.respond, { inviteId: invite._id, yes: true });
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({
      up: false,
      loweredBy: { _id: notionId, title: "Dumpling run" },
    });
    expect(await ben.query(api.statuses.mine, {})).toMatchObject({ up: true, loweredBy: null });
    // Changing the party's hand does not pull Ana out of her plan.
    await raise(ben, { mood: "chaotic" });
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({ up: false, mood: "chaotic" });
  });

  test("is all or nobody, and a party you cannot see cannot be asked", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const [ana, zed] = [await person(t, "Ana"), await person(t, "Zed")];
    await formParty(t, ana, kid);
    await raise(ana);
    const notionId = await makeNotion(zed);
    const partyId = (await ana.query(api.parties.mine, {})).party!._id;
    const invite = () =>
      zed.mutation(api.lobby.invite, { notionId, userIds: [], partyIds: [partyId] });
    expect(await invite()).toEqual([]);

    // Zed is a friend of both, but someone in his plan is a stranger to the kid.
    await befriend(t, zed, ana);
    await befriend(t, zed, kid);
    const other = await person(t, "Other");
    await t.run((ctx) =>
      ctx.db.insert("members", { notionId, userId: other.id, role: "member", joinedAt: 0 }),
    );
    expect((await invite()).map((r) => r.outcome)).toEqual(["not_allowed", "not_allowed"]);
    expect(await ana.query(api.invites.mine, {})).toEqual([]);
  });

  test("robots treat a party as people who chose each other", async () => {
    const t = setup();
    const [ana, ben, zed] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Zed")];
    await formParty(t, ana, ben);
    await raise(ana, { openTo: "strangers" });
    await raiseHand(t, zed);
    const userIds = [ana.id, ben.id, zed.id];
    expect(await t.query(internal.access.checkMatch, { userIds })).toBe(true);
  });
});

async function friendOf(t: T, who: Person, name: string) {
  const friend = await person(t, name);
  await befriend(t, who, friend);
  return friend;
}
