import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { Id, TableNames } from "./_generated/dataModel";
import { befriend, bornYearsAgo, HERE, makeNotion, namesIn, person, Person, setup, T } from "./test.setup";
import { PLACE_TO_BE_DECIDED } from "../lib/notionJoin";

const THERE = { lat: 48.43, lng: -123.36 };

/** Fills a room with everything a Notion can hold. */
async function fillRoom(t: T, notionId: Id<"notions">, owner: Person) {
  await owner.mutation(api.tripPlanner.addItem, { notionId, label: "Dumplings", timeLabel: "7 PM" });
  const second = await owner.mutation(api.tripPlanner.addItem, {
    notionId,
    label: "Bubble tea",
    timeLabel: "8 PM",
  });
  await owner.mutation(api.tripPlanner.setItemLocation, {
    notionId,
    itemId: second,
    ...THERE,
    placeName: "Tea House",
  });
  const start = await owner.mutation(api.mapFeatures.addPin, { notionId, kind: "start", ...HERE });
  await owner.mutation(api.mapFeatures.addPin, { notionId, kind: "end", ...THERE, label: "Bus" });
  await owner.mutation(api.mapFeatures.addRoute, {
    notionId,
    mode: "drawn",
    coordinates: [HERE, THERE],
  });
  await owner.mutation(api.notions.setEnterPoint, { notionId, pinId: start });

  const voteId = await owner.mutation(api.votes.createVote, {
    notionId,
    question: "Where?",
    options: ["A", "B"],
  });
  await owner.mutation(api.votes.castBallot, { voteId, optionIndex: 0 });
  await owner.mutation(api.schedule.proposeSlot, { notionId, label: "Sat", startTime: Date.now() });
  await owner.mutation(api.equipment.addItem, { notionId, label: "Umbrella" });
  await owner.mutation(api.messages.send, { notionId, body: "secret chat" });
  await t.run(async (ctx) => {
    const at = { createdAt: Date.now() };
    await ctx.db.insert("expenses", {
      notionId, paidBy: owner.id, description: "Taxi", amountCents: 900, ...at,
    });
    await ctx.db.insert("contactShares", {
      notionId, fromUserId: owner.id, toUserId: owner.id, fields: { phone: "555" }, updatedAt: 0, ...at,
    });
    await ctx.db.insert("notionConnections", {
      notionId, provider: "discord", endpoint: "https://discord.example/secret", label: "x",
      createdBy: owner.id, forwardMessages: true, ...at,
    });
    await ctx.db.insert("supervisions", {
      notionId, supervisedId: owner.id, supervisorId: owner.id, state: "active", shareLocation: true, ...at,
    });
    await ctx.db.insert("safehands", {
      notionId, userId: owner.id, contactId: owner.id, contactState: "agreed", trigger: "button",
      level: "alert", state: "set_up", dueAt: 0, sendLocation: false, sendPlan: true, ...at,
    });
    await ctx.db.insert("letKnows", {
      notionId, fromUserId: owner.id, toUserId: owner.id, text: "hi",
      plan: { title: "x", placeName: "y", ...HERE }, ...at,
    });
  });
}

const inviteOf = async (who: Person) => (await who.query(api.invites.mine, {}))[0];
const draftOf = async (who: Person) =>
  await who.query(api.copyNotion.draft, { inviteId: (await inviteOf(who))._id });

const form = (changes: Partial<(typeof api.copyNotion.launch)["_args"]> = {}) => ({
  title: "My dumpling run",
  blurb: "",
  mood: "food",
  placeName: "Chinatown",
  ...HERE,
  leaveInMinutes: 0,
  walkMinutes: 0,
  type: "private" as const,
  invitedUserIds: [],
  bringMap: true,
  ...changes,
});

/** Ana's plan, with Ben invited to it. */
async function planWithInvite(options: Parameters<typeof makeNotion>[1] = {}) {
  const t = setup();
  const ana = await person(t, "Ana");
  const ben = await person(t, "Ben");
  await befriend(t, ana, ben);
  const notionId = await makeNotion(ana, { ...options, invite: [ben] });
  await fillRoom(t, notionId, ana);
  return { t, ana, ben, notionId };
}

describe("what a copy takes", () => {
  test("a public plan brings its stops, pins and routes, as the copier's own", async () => {
    const { t, ben, notionId } = await planWithInvite({ type: "public" });
    const draft = await draftOf(ben);
    if (draft.refusal !== null) throw new Error(draft.refusal);
    expect(draft.stops.map((stop) => [stop.label, stop.placeName])).toEqual([
      ["Dumplings", undefined],
      ["Bubble tea", "Tea House"],
    ]);
    expect(draft).toMatchObject({ title: "Dumpling run", mapItems: 3, detailsStay: false });
    expect(draft.place).toMatchObject({ name: "Chinatown", ...HERE });

    const copyId = await ben.mutation(api.copyNotion.launch, {
      ...form({ stops: draft.stops }),
      inviteId: (await inviteOf(ben))._id,
    });
    const items = await ben.query(api.tripPlanner.list, { notionId: copyId });
    expect(items.map((item) => [item.label, item.addedBy])).toEqual([
      ["Dumplings", ben.id],
      ["Bubble tea", ben.id],
    ]);
    const pins = await ben.query(api.mapFeatures.listPins, { notionId: copyId });
    const routes = await ben.query(api.mapFeatures.listRoutes, { notionId: copyId });
    expect(pins.map((pin) => [pin.kind, pin.createdBy])).toEqual([["start", ben.id], ["end", ben.id]]);
    // Links point at the copy's own pins, not at the original's.
    expect(routes).toMatchObject([{ startPinId: pins[0]._id, endPinId: pins[1]._id, createdBy: ben.id }]);
    const copy = await t.run((ctx) => ctx.db.get(copyId));
    expect(copy).toMatchObject({
      title: "My dumpling run",
      type: "private",
      createdBy: ben.id,
      copiedFromId: notionId,
      enterPinId: pins[0]._id,
    });
  });

  test("a private plan brings only what its invite shows", async () => {
    const { ben } = await planWithInvite();
    expect(await draftOf(ben)).toMatchObject({
      refusal: null,
      title: "Dumpling run",
      stops: [],
      mapItems: 0,
      detailsStay: true,
    });
    const copyId = await ben.mutation(api.copyNotion.launch, {
      ...form(),
      inviteId: (await inviteOf(ben))._id,
    });
    expect(await ben.query(api.mapFeatures.listPins, { notionId: copyId })).toEqual([]);
    expect(await ben.query(api.mapFeatures.listRoutes, { notionId: copyId })).toEqual([]);
    expect(await ben.query(api.tripPlanner.list, { notionId: copyId })).toEqual([]);
  });

  test("so does a public plan whose owner approves people", async () => {
    const { ben } = await planWithInvite({ type: "public", requiresApproval: true });
    expect(await draftOf(ben)).toMatchObject({ stops: [], mapItems: 0, detailsStay: true });
  });

  test("never the people, the talk, the secrets or anything about safety", async () => {
    const { t, ben, notionId } = await planWithInvite({
      type: "public",
      joinPassword: "open sesame",
      memberCap: 5,
    });
    await t.run((ctx) => ctx.db.patch(notionId, { houseRules: "Shoes off", demoKey: "demo" }));
    const copyId = await ben.mutation(api.copyNotion.launch, {
      ...form(),
      inviteId: (await inviteOf(ben))._id,
    });
    expect(await namesIn(t, copyId)).toEqual(["Ben"]);

    const [copy, original] = await t.run(async (ctx) =>
      Promise.all([ctx.db.get(copyId), ctx.db.get(notionId)]),
    );
    expect(copy!.inviteCode).not.toBe(original!.inviteCode);
    for (const field of ["joinPassword", "memberCap", "houseRules", "sponsor", "demoKey"] as const) {
      expect(copy![field]).toBeUndefined();
    }

    // Every table that belongs to a room, except the ones a copy may have.
    const empty: TableNames[] = [
      "messages", "votes", "scheduleSlots", "availabilityPolls", "expenses", "equipmentItems",
      "contactShares", "reviews", "notionConnections", "joinRequests", "notionInvites",
      "supervisions", "safehands", "safehandIncidents", "letKnows",
    ];
    for (const table of empty) {
      const rows = await t.run((ctx) => ctx.db.query(table).collect());
      expect(rows.filter((row) => "notionId" in row && row.notionId === copyId), table).toEqual([]);
    }
    const checkIns = await t.run((ctx) => ctx.db.query("checkIns").collect());
    expect(checkIns.filter((row) => row.notionId === copyId).map((row) => row.userId)).toEqual([ben.id]);
  });

  test("the copy does not say where it came from", async () => {
    const { ben, notionId } = await planWithInvite({ type: "public" });
    const copyId = await ben.mutation(api.copyNotion.launch, {
      ...form({ type: "public" }),
      inviteId: (await inviteOf(ben))._id,
    });
    const seen = [
      await ben.query(api.notions.get, { notionId: copyId }),
      await ben.query(api.notions.mine, {}),
      await ben.query(api.notions.open, { ...HERE, radiusMeters: 5000 }),
    ];
    expect(JSON.stringify(seen[0])).not.toContain(notionId);
    expect(JSON.stringify(seen)).not.toContain("copiedFromId");
  });

  test("a place still to be decided is left for the copier to pick", async () => {
    const { t, ben, notionId } = await planWithInvite({ type: "public" });
    await t.run((ctx) => ctx.db.patch(notionId, { placeName: PLACE_TO_BE_DECIDED }));
    expect(await draftOf(ben)).toMatchObject({ place: null });
  });

  test("the map can stay behind, and gathering points go once the place changes", async () => {
    const { t, ben } = await planWithInvite({ type: "public" });
    const inviteId = (await inviteOf(ben))._id;
    const copyId = await ben.mutation(api.copyNotion.launch, { ...form(THERE), inviteId });
    expect((await t.run((ctx) => ctx.db.get(copyId)))!.enterPinId).toBeUndefined();

    const other = await planWithInvite({ type: "public" });
    const bare = await other.ben.mutation(api.copyNotion.launch, {
      ...form({ bringMap: false }),
      inviteId: (await inviteOf(other.ben))._id,
    });
    expect(await other.ben.query(api.mapFeatures.listPins, { notionId: bare })).toEqual([]);
  });
});

describe("the invite", () => {
  test("stays open while copying, and is answered once the copy is launched", async () => {
    const { t, ben, ana, notionId } = await planWithInvite();
    await draftOf(ben);
    const invite = await inviteOf(ben);
    expect(invite).toBeDefined();
    const args = { ...form(), inviteId: invite._id };
    await ben.mutation(api.copyNotion.launch, args);
    expect(await inviteOf(ben)).toBeUndefined();
    // Not a yes: Ben is not in Ana's plan, and Ana is not told that it was copied.
    expect(await namesIn(t, notionId)).toEqual(["Ana"]);
    expect(await ana.query(api.notifications.list, {})).toEqual([]);
    // A second tap does not make a second copy.
    await expect(ben.mutation(api.copyNotion.launch, args)).rejects.toThrow("no longer open");
    expect(await ben.query(api.notions.mine, {})).toHaveLength(1);
  });

  test("a full plan can still be copied", async () => {
    const { t, ben, ana, notionId } = await planWithInvite({ type: "public", memberCap: 2 });
    const cai = await person(t, "Cai");
    await befriend(t, ana, cai);
    await cai.mutation(api.notions.join, { notionId });
    expect((await inviteOf(ben)).refusal).toBe("This plan is full.");
    expect(await draftOf(ben)).toMatchObject({ refusal: null, title: "Dumpling run" });
  });
});

describe("who may copy", () => {
  test("only the person invited", async () => {
    const { t, ben } = await planWithInvite({ type: "public" });
    const eve = await person(t, "Eve");
    const inviteId = (await inviteOf(ben))._id;
    expect(await eve.query(api.copyNotion.draft, { inviteId })).toEqual({
      refusal: "This invite is no longer open.",
    });
    await expect(eve.mutation(api.copyNotion.launch, { ...form(), inviteId })).rejects.toThrow();
    await expect(t.query(api.copyNotion.draft, { inviteId })).rejects.toThrow("Not signed in");
  });

  test("not once they may no longer see the plan", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    await befriend(t, ana, kid);
    const notionId = await makeNotion(ana, { type: "public", invite: [kid] });
    const stranger = await person(t, "Stranger");
    await stranger.mutation(api.notions.join, { notionId });
    const refused = await draftOf(kid);
    expect(Object.keys(refused)).toEqual(["refusal"]);
    expect(refused.refusal).toContain("only open to friends");
    await expect(
      kid.mutation(api.copyNotion.launch, { ...form(), inviteId: (await inviteOf(kid))._id }),
    ).rejects.toThrow("only open to friends");
  });

  test("not after a block or a no", async () => {
    const { ben, ana } = await planWithInvite({ type: "public" });
    const inviteId = (await inviteOf(ben))._id;
    await ana.mutation(api.friends.block, { userId: ben.id });
    expect((await ben.query(api.copyNotion.draft, { inviteId })).refusal).not.toBeNull();

    const again = await planWithInvite({ type: "public" });
    const second = (await inviteOf(again.ben))._id;
    await again.ben.mutation(api.invites.respond, { inviteId: second, yes: false });
    expect((await again.ben.query(api.copyNotion.draft, { inviteId: second })).refusal).not.toBeNull();
  });

  test("a public copy still needs the ID check", async () => {
    const { t, ben } = await planWithInvite();
    await t.run((ctx) => ctx.db.patch(ben.id, { idVerified: false }));
    const inviteId = (await inviteOf(ben))._id;
    await expect(
      ben.mutation(api.copyNotion.launch, { ...form({ type: "public" }), inviteId }),
    ).rejects.toThrow("ID verification");
    // Nothing happened, so the invite is still there to answer.
    expect((await inviteOf(ben))._id).toBe(inviteId);
  });
});
