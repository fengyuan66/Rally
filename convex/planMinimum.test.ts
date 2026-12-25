import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { befriend, HERE, makeNotion, namesIn, NEARBY, person, Person, setup, T } from "./test.setup";

const START = Date.parse("2026-06-27T02:00:00Z");
const HOUR = 60 * 60_000;
beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => void vi.useRealTimers());

async function passTime(t: T, ms: number) {
  vi.advanceTimersByTime(ms);
  await t.finishInProgressScheduledFunctions();
}

const raise = (who: Person, when: "now" | "tonight" = "tonight") =>
  who.mutation(api.statuses.raise, {
    openTo: "anyone",
    when,
    timeZone: "America/Vancouver",
    mood: "food",
    freeText: "",
    ...NEARBY,
  });
const isUp = async (who: Person) => (await who.query(api.statuses.mine, {}))?.up ?? false;

const planWith = (
  owner: Person,
  options: Partial<(typeof api.notions.create)["_args"]> = {},
): Promise<Id<"notions">> =>
  owner.mutation(api.notions.create, {
    title: "Karaoke",
    blurb: "",
    mood: "chaotic",
    placeName: "Chinatown",
    ...HERE,
    leaveInMinutes: 0,
    walkMinutes: 5,
    type: "private",
    origin: "user",
    invitedUserIds: [],
    minYeses: 4,
    answerBy: START + HOUR,
    ...options,
  });

async function sayYes(notionId: Id<"notions">, from: Person, ...people: Person[]) {
  await from.mutation(api.lobby.invite, {
    notionId,
    userIds: people.map((p) => p.id),
    partyIds: [],
  });
  for (const who of people) {
    const [invite] = await who.query(api.invites.mine, {});
    await who.mutation(api.invites.respond, { inviteId: invite._id, yes: true });
  }
}

const stateOf = (t: T, notionId: Id<"notions">) =>
  t.run(async (ctx) => {
    const { planState, state } = (await ctx.db.get(notionId))!;
    return { planState, state };
  });

describe("setting a minimum", () => {
  test("is optional, and needs both parts to make sense", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    const plain = await planWith(ana, { minYeses: undefined, answerBy: undefined });
    expect((await stateOf(t, plain)).planState).toBeUndefined();

    const refused = async (options: Parameters<typeof planWith>[1], why: RegExp) =>
      await expect(planWith(ana, options)).rejects.toThrow(why);
    await refused({ answerBy: undefined }, /time to answer by/);
    await refused({ minYeses: undefined }, /time to answer by/);
    await refused({ minYeses: 1 }, /at least 2/);
    await refused({ minYeses: 2.5 }, /at least 2/);
    await refused({ memberCap: 3 }, /most people/);
    await refused({ answerBy: START - 1 }, /already passed/);
    await refused({ startsAt: START + HOUR / 2 }, /before the plan starts/);
  });

  test("the cap cannot go below it while people are answering", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    const notionId = await planWith(ana);
    await expect(ana.mutation(api.notions.updateLobby, { notionId, memberCap: 3 })).rejects.toThrow(
      /needs 4 people/,
    );
  });
});

describe("enough yeses", () => {
  test("confirm the plan at once, and its time running out changes nothing", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await raise(ben);
    const notionId = await planWith(ana, { minYeses: 2 });
    expect(await stateOf(t, notionId)).toEqual({ planState: "gathering", state: "open" });
    await sayYes(notionId, ana, ben);
    expect(await stateOf(t, notionId)).toEqual({ planState: "confirmed", state: "open" });
    for (const who of [ana, ben]) {
      const texts = (await who.query(api.notifications.list, {})).map((n) => n.text);
      expect(texts).toContain("“Karaoke” is on: 2 people are in.");
    }
    await passTime(t, 2 * HOUR);
    expect(await stateOf(t, notionId)).toEqual({ planState: "confirmed", state: "open" });
    expect(await isUp(ben)).toBe(false);
  });
});

describe("too few yeses in time", () => {
  test("close the plan, clear invites, tell everyone, and put hands back up", async () => {
    const t = setup();
    const [zed, ana, ben, cat] = [
      await person(t, "Zed"),
      await person(t, "Ana"),
      await person(t, "Ben"),
      await person(t, "Cat"),
    ];
    for (const who of [zed, ana, ben, cat]) await raise(who);
    const notionId = await planWith(zed);
    // Zed waits in the Lobby until the first yes.
    expect(await isUp(zed)).toBe(true);
    await sayYes(notionId, zed, ana, ben);
    await zed.mutation(api.lobby.invite, { notionId, userIds: [cat.id], partyIds: [] });
    expect(await Promise.all([zed, ana, ben, cat].map(isUp))).toEqual([false, false, false, true]);

    await passTime(t, HOUR);
    expect(await stateOf(t, notionId)).toEqual({ planState: "fell_through", state: "closed" });
    expect(await Promise.all([zed, ana, ben, cat].map(isUp))).toEqual([true, true, true, true]);
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({ loweredBy: null });
    expect(await cat.query(api.invites.mine, {})).toEqual([]);

    const latest = async (who: Person) => (await who.query(api.notifications.list, {}))[0];
    expect(await latest(ana)).toMatchObject({
      text: "“Karaoke” isn’t happening: it got 3 of the 4 people it needed. Your hand is back up in the Lobby.",
      link: "/lobby",
    });
    expect((await latest(cat)).text).toMatch(/you don’t need to answer/);
  });

  test("make nobody a no-show, even if the owner then closes it or reviews people", async () => {
    const t = setup();
    const [zed, ana] = [await person(t, "Zed"), await person(t, "Ana")];
    await raise(ana);
    const notionId = await planWith(zed);
    await sayYes(notionId, zed, ana);
    await passTime(t, HOUR);
    await zed.mutation(api.notions.close, { notionId });
    for (const who of [zed, ana]) {
      expect((await who.query(api.checkins.myHistory, {})).noShows).toBe(0);
    }
    const review = { notionId, subjectId: ana.id, rating: 1, comment: "", showedUp: false };
    await expect(zed.mutation(api.reviews.submit, review)).rejects.toThrow(/never happened/);
    await expect(ana.mutation(api.notions.join, { notionId })).resolves.toBeTruthy();
    expect((await ana.query(api.checkins.myHistory, {})).noShows).toBe(0);
  });

  test("is safe to run twice, and does nothing early", async () => {
    const t = setup();
    const [zed, ana] = [await person(t, "Zed"), await person(t, "Ana")];
    await raise(ana);
    const notionId = await planWith(zed);
    await sayYes(notionId, zed, ana);
    await t.mutation(internal.planMinimum.settle, { notionId });
    expect((await stateOf(t, notionId)).planState).toBe("gathering");
    await passTime(t, HOUR);
    const told = (await ana.query(api.notifications.list, {})).length;
    await ana.mutation(api.statuses.lower, {});
    await t.mutation(internal.planMinimum.settle, { notionId });
    expect(await isUp(ana)).toBe(false);
    expect(await ana.query(api.notifications.list, {})).toHaveLength(told);
  });

  test("a hand stays down if its time is up, it was lowered, or its owner left", async () => {
    const t = setup();
    const [zed, late, lowered, left] = [
      await person(t, "Zed"),
      await person(t, "Late"),
      await person(t, "Lowered"),
      await person(t, "Left"),
    ];
    await raise(late, "now");
    await raise(lowered);
    await raise(left);
    const notionId = await planWith(zed, { minYeses: 5, answerBy: START + 3 * HOUR });
    await sayYes(notionId, zed, late, lowered, left);
    await lowered.mutation(api.statuses.lower, {});
    await left.mutation(api.notions.leave, { notionId });
    expect(await left.query(api.statuses.mine, {})).toMatchObject({ loweredBy: null });
    await passTime(t, 3 * HOUR);
    expect((await stateOf(t, notionId)).planState).toBe("fell_through");
    expect(await Promise.all([late, lowered, left].map(isUp))).toEqual([false, false, false]);
    // Nor is someone whose time ran out told that their hand is up again.
    const [notice] = await late.query(api.notifications.list, {});
    expect(notice.text).toMatch(/isn’t happening: it got/);
    expect(notice.text).not.toMatch(/back up/);
  });

  test("a hand stays down for another plan its owner is in", async () => {
    const t = setup();
    const [zed, yan, ana] = [await person(t, "Zed"), await person(t, "Yan"), await person(t, "Ana")];
    await befriend(t, yan, ana);
    await raise(ana);
    const first = await planWith(zed);
    await sayYes(first, zed, ana);
    const second = await planWith(yan, { answerBy: START + 2 * HOUR });
    await sayYes(second, yan, ana);
    await passTime(t, HOUR);
    expect(await isUp(ana)).toBe(false);
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({ loweredBy: { _id: second } });
    await passTime(t, HOUR);
    expect(await isUp(ana)).toBe(true);
  });
});

test("the whole story: a party, a stranger's plan, and back to the Lobby together", async () => {
  const t = setup();
  const [ana, ben, zed] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Zed")];
  await befriend(t, ana, ben);
  await ana.mutation(api.parties.invite, { userIds: [ben.id] });
  const { invites } = await ben.query(api.parties.mine, {});
  await ben.mutation(api.parties.respond, { partyId: invites[0].partyId, yes: true });
  await raise(ana);

  const [group] = (await zed.query(api.lobby.around, NEARBY)).groups;
  expect(group.people.map((p) => p.name)).toEqual(["Ana", "Ben"]);
  const notionId = await planWith(zed);
  await zed.mutation(api.lobby.invite, { notionId, userIds: [], partyIds: [group.partyId!] });
  for (const who of [ana, ben]) {
    const [invite] = await who.query(api.invites.mine, {});
    expect(invite.notion?.minimum).toEqual({ people: 4, answerBy: START + HOUR });
    await who.mutation(api.invites.respond, { inviteId: invite._id, yes: true });
  }
  expect(await namesIn(t, notionId)).toEqual(["Ana", "Ben", "Zed"]);
  expect((await zed.query(api.lobby.around, NEARBY)).groups).toEqual([]);

  await passTime(t, HOUR);
  const [back] = (await zed.query(api.lobby.around, NEARBY)).groups;
  expect(back.people.map((p) => p.name)).toEqual(["Ana", "Ben"]);
  expect(back.partyId).toBe(group.partyId);
});

test("a plan without a minimum is untouched by any of this", async () => {
  const t = setup();
  const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
  await raise(ben);
  const notionId = await makeNotion(ana);
  await sayYes(notionId, ana, ben);
  expect(await isUp(ben)).toBe(false);
  await passTime(t, 48 * HOUR);
  expect(await stateOf(t, notionId)).toEqual({ planState: undefined, state: "open" });
});

describe("a plan its owner ends", () => {
  const review = (notionId: Id<"notions">, subjectId: Id<"users">) => ({
    notionId, subjectId, rating: 1, comment: "", showedUp: false,
  });
  const noShows = async (who: Person) => (await who.query(api.checkins.myHistory, {})).noShows;

  test("before it starts is called off: hands go back up, nobody is rated or a no-show", async () => {
    const t = setup();
    const [zed, ana] = [await person(t, "Zed"), await person(t, "Ana")];
    await raise(ana);
    const notionId = await planWith(zed, { minYeses: 2, startsAt: START + 4 * HOUR });
    await sayYes(notionId, zed, ana);
    expect((await stateOf(t, notionId)).planState).toBe("confirmed");
    expect(await isUp(ana)).toBe(false);

    const toldZed = (await zed.query(api.notifications.list, {})).length;
    await zed.mutation(api.notions.close, { notionId });
    expect(await stateOf(t, notionId)).toEqual({ planState: "fell_through", state: "closed" });
    expect(await isUp(ana)).toBe(true);
    expect((await ana.query(api.notifications.list, {}))[0].text).toBe(
      "Zed called off “Karaoke”. Your hand is back up in the Lobby.",
    );
    expect(await zed.query(api.notifications.list, {})).toHaveLength(toldZed);
    for (const who of [zed, ana]) expect(await noShows(who)).toBe(0);
    await expect(ana.mutation(api.reviews.submit, review(notionId, zed.id))).rejects.toThrow(/never happened/);
  });

  test("while it is still short of its minimum is called off too", async () => {
    const t = setup();
    const [zed, ana] = [await person(t, "Zed"), await person(t, "Ana")];
    await raise(ana);
    const notionId = await planWith(zed);
    await sayYes(notionId, zed, ana);
    await zed.mutation(api.notions.close, { notionId });
    expect(await stateOf(t, notionId)).toEqual({ planState: "fell_through", state: "closed" });
  });

  test("once it has started is simply over, and can be reviewed", async () => {
    const t = setup();
    const [zed, ana] = [await person(t, "Zed"), await person(t, "Ana")];
    await raise(ana);
    const notionId = await planWith(zed, { minYeses: 2, startsAt: START + 2 * HOUR });
    await sayYes(notionId, zed, ana);
    await passTime(t, 3 * HOUR);
    await zed.mutation(api.notions.close, { notionId });
    expect(await stateOf(t, notionId)).toEqual({ planState: "confirmed", state: "closed" });
    await ana.mutation(api.reviews.submit, review(notionId, zed.id));
  });

  test("can only be ended by its owner", async () => {
    const t = setup();
    const [zed, ana] = [await person(t, "Zed"), await person(t, "Ana")];
    await raise(ana);
    const notionId = await planWith(zed, { minYeses: 2, startsAt: START + 4 * HOUR });
    await sayYes(notionId, zed, ana);
    await expect(ana.mutation(api.notions.close, { notionId })).rejects.toThrow();
    expect((await stateOf(t, notionId)).state).toBe("open");
  });
});
