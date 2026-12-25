import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import {
  befriend,
  bornYearsAgo,
  HERE,
  makeNotion,
  person,
  Person,
  setup,
  T,
} from "./test.setup";

type Notion = Id<"notions">;

/** A plan these people were all in. Everyone checked in unless listed in `noShows`. */
async function planWith(t: T, owner: Person, others: Person[], noShows: Person[] = []) {
  const notionId = await makeNotion(owner, { type: "public" });
  for (const who of others) await who.mutation(api.notions.join, { notionId });
  for (const who of [owner, ...others]) {
    if (!noShows.includes(who)) await who.mutation(api.checkins.checkIn, { notionId, ...HERE });
  }
  return notionId;
}
async function closedPlan(t: T, owner: Person, others: Person[], noShows: Person[] = []) {
  const notionId = await planWith(t, owner, others, noShows);
  await owner.mutation(api.notions.close, { notionId });
  return notionId;
}

const groupOf = (who: Person, notionId: Notion) => who.query(api.afterwards.group, { notionId });
const namesFor = async (who: Person, notionId: Notion) =>
  (await groupOf(who, notionId))?.people.map((p) => p.user.name);
const goBack = async (who: Person, notionId: Notion, ...to: Person[]) =>
  (await who.mutation(api.afterwards.goBack, { notionId, userIds: to.map((p) => p.id) })).map(
    (r) => r.outcome,
  );

async function people(t: T, ...names: string[]) {
  const made = [];
  for (const name of names) made.push(await person(t, name));
  return made;
}

describe("three people who met through a plan", () => {
  test("can become friends", async () => {
    const t = setup();
    const [ana, ben, cat] = await people(t, "Ana", "Ben", "Cat");
    const notionId = await closedPlan(t, ana, [ben, cat]);
    expect(await groupOf(ana, notionId)).toMatchObject({
      iCameAlong: true,
      people: [
        { user: { name: "Ben" }, relation: "none", cameAlong: true, party: null },
        { user: { name: "Cat" }, relation: "none", cameAlong: true, party: null },
      ],
    });

    await ana.mutation(api.friends.request, { userId: ben.id });
    expect((await groupOf(ana, notionId))!.people[0].relation).toBe("sent");
    expect((await groupOf(ben, notionId))!.people[0].relation).toBe("received");
    await ben.mutation(api.friends.accept, { userId: ana.id });
    expect((await groupOf(ben, notionId))!.people[0].relation).toBe("friends");

    // Someone who said no is not given away.
    await ana.mutation(api.friends.request, { userId: cat.id });
    await cat.mutation(api.friends.decline, { userId: ana.id });
    expect((await groupOf(ana, notionId))!.people[1].relation).toBe("sent");
  });

  test("can go back to the Lobby together, friends or not, each saying yes", async () => {
    const t = setup();
    const [ana, ben, cat] = await people(t, "Ana", "Ben", "Cat");
    const notionId = await closedPlan(t, ana, [ben, cat]);
    expect(await goBack(ana, notionId, ben, cat)).toEqual(["sent", "sent"]);
    expect((await groupOf(ana, notionId))!.people.map((p) => p.party)).toEqual(["asked", "asked"]);

    for (const who of [ben, cat]) {
      const { invites } = await who.query(api.parties.mine, {});
      expect(invites).toHaveLength(1);
      await who.mutation(api.parties.respond, { partyId: invites[0].partyId, yes: true });
    }
    expect((await groupOf(cat, notionId))!.people.map((p) => p.party)).toEqual(["in", "in"]);
    const { party } = await ben.query(api.parties.mine, {});
    expect(party!.people).toHaveLength(3);
    const row = await t.run((ctx) => ctx.db.get(party!._id));
    expect(row).toMatchObject({ fromNotionId: notionId, state: "active" });
  });

  test("someone who says no still reads as asked, and is not asked again", async () => {
    const t = setup();
    const [ana, ben, cat] = await people(t, "Ana", "Ben", "Cat");
    const notionId = await closedPlan(t, ana, [ben, cat]);
    await goBack(ana, notionId, ben, cat);
    const { invites } = await ben.query(api.parties.mine, {});
    await ben.mutation(api.parties.respond, { partyId: invites[0].partyId, yes: false });
    expect((await groupOf(ana, notionId))!.people[0].party).toBe("asked");
    expect(await goBack(ana, notionId, ben)).toEqual(["already_invited"]);
  });
});

describe("who it is for", () => {
  test("an outsider can neither look nor ask, and cannot be asked", async () => {
    const t = setup();
    const [ana, ben, out] = await people(t, "Ana", "Ben", "Out");
    const notionId = await closedPlan(t, ana, [ben]);
    await befriend(t, ana, out);
    await expect(groupOf(out, notionId)).rejects.toThrow("not a member");
    await expect(goBack(out, notionId, ben)).rejects.toThrow("not a member");
    await expect(goBack(ana, notionId, out)).rejects.toThrow("were in this plan");
    expect(await ana.query(api.parties.mine, {})).toMatchObject({ party: null });
  });

  test("nothing while the plan is still going", async () => {
    const t = setup();
    const [ana, ben] = await people(t, "Ana", "Ben");
    const notionId = await planWith(t, ana, [ben]);
    expect(await groupOf(ana, notionId)).toBeNull();
    await expect(goBack(ana, notionId, ben)).rejects.toThrow("once this plan is over");
  });

  test("nothing for a plan that fell through", async () => {
    const t = setup();
    const [ana, ben] = await people(t, "Ana", "Ben");
    const notionId = await closedPlan(t, ana, [ben]);
    await t.run((ctx) => ctx.db.patch(notionId, { planState: "fell_through" }));
    expect(await groupOf(ana, notionId)).toBeNull();
    await expect(goBack(ana, notionId, ben)).rejects.toThrow("once this plan is over");
  });

  test("a block hides both from each other, whoever made it, and says nothing", async () => {
    const t = setup();
    const [ana, ben, cat] = await people(t, "Ana", "Ben", "Cat");
    const notionId = await closedPlan(t, ana, [ben, cat]);
    await ben.mutation(api.friends.block, { userId: ana.id });
    expect(await namesFor(ana, notionId)).toEqual(["Cat"]);
    expect(await namesFor(ben, notionId)).toEqual(["Cat"]);
    expect(Object.keys((await groupOf(ana, notionId))!).sort()).toEqual(["iCameAlong", "people"]);
    // A modified client that asks anyway gets nowhere.
    expect(await goBack(ana, notionId, ben, cat)).toEqual(["not_allowed", "sent"]);
    expect(await ben.query(api.parties.mine, {})).toMatchObject({ invites: [] });
  });

  test("someone under 18 only ever sees, and is seen by, friends", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(16) });
    const [ana, stranger] = await people(t, "Ana", "Stranger");
    await befriend(t, kid, ana);
    const notionId = await planWith(t, ana, [kid]);
    // The doors refuse this. If it ever happened, Afterwards must still hold.
    await t.run((ctx) =>
      ctx.db.insert("members", { notionId, userId: stranger.id, role: "member", joinedAt: 0 }),
    );
    await ana.mutation(api.notions.close, { notionId });
    expect(await namesFor(kid, notionId)).toEqual(["Ana"]);
    expect(await namesFor(stranger, notionId)).toEqual(["Ana"]);
    expect(await namesFor(ana, notionId)).toEqual(["Kid", "Stranger"]);
    expect(await goBack(kid, notionId, stranger)).toEqual(["not_allowed"]);
    expect(await goBack(stranger, notionId, kid)).toEqual(["not_allowed"]);
  });
});

describe("someone who did not turn up", () => {
  test("is marked, so the screen does not push them, and can still be added", async () => {
    const t = setup();
    const [ana, ben, cat] = await people(t, "Ana", "Ben", "Cat");
    const notionId = await closedPlan(t, ana, [ben, cat], [cat]);
    expect((await groupOf(ana, notionId))!.people.map((p) => p.cameAlong)).toEqual([true, false]);
    expect((await groupOf(cat, notionId))!.iCameAlong).toBe(false);
    expect(await goBack(ana, notionId, cat)).toEqual(["sent"]);
  });

  test("the viewer's own review counts for more than a missed check-in, and only theirs", async () => {
    const t = setup();
    const [ana, ben, cat] = await people(t, "Ana", "Ben", "Cat");
    const notionId = await closedPlan(t, ana, [ben, cat], [cat]);
    const review = (who: Person, subject: Person, showedUp: boolean) =>
      who.mutation(api.reviews.submit, {
        notionId,
        subjectId: subject.id,
        rating: 4,
        comment: "",
        showedUp,
      });
    await review(ana, cat, true);
    await review(ana, ben, false);
    expect((await groupOf(ana, notionId))!.people.map((p) => p.cameAlong)).toEqual([false, true]);
    expect((await groupOf(ben, notionId))!.people.map((p) => p.cameAlong)).toEqual([true, false]);
    expect((await groupOf(ben, notionId))!.iCameAlong).toBe(true);
  });
});
