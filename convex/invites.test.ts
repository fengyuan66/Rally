import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { sendInvite } from "./invites";
import { notify } from "./notifications";
import {
  befriend,
  bornYearsAgo,
  HERE,
  makeNotion,
  namesIn,
  person,
  Person,
  raiseHand,
  setup,
  T,
} from "./test.setup";

const checkInsFor = (t: T, notionId: Id<"notions">) =>
  t.run((ctx) =>
    ctx.db
      .query("checkIns")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect(),
  );

async function invite(from: Person, notionId: Id<"notions">, to: Person) {
  const [{ outcome }] = await from.mutation(api.invites.send, { notionId, toUserIds: [to.id] });
  return outcome;
}

async function answer(who: Person, yes: boolean) {
  const [first] = await who.query(api.invites.mine, {});
  return await who.mutation(api.invites.respond, { inviteId: first._id, yes });
}

describe("being invited is not being in", () => {
  test("the whole story: friends, an invite, and in only after saying yes", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    const code = await ana.mutation(api.friends.makeCode, {});
    await ben.mutation(api.friends.requestByCode, { code });
    await ana.mutation(api.friends.accept, { userId: ben.id });

    const notionId = await makeNotion(ana, { invite: [ben] });
    expect(await namesIn(t, notionId)).toEqual(["Ana"]);
    expect(await ben.query(api.notions.mine, {})).toEqual([]);
    await expect(ben.mutation(api.messages.send, { notionId, body: "hi" })).rejects.toThrow();

    expect(await answer(ben, true)).toBe(notionId);
    expect(await namesIn(t, notionId)).toEqual(["Ana", "Ben"]);
    expect(await ben.query(api.invites.mine, {})).toEqual([]);
    expect(await ana.query(api.notifications.list, {})).toMatchObject([
      { text: "Ben said yes to “Dumpling run”.", link: `/notion/${notionId}`, read: false },
      { text: "Ben wants to be friends." },
    ]);
  });

  test("someone who never answered, or said no, is never a no-show", async () => {
    const t = setup();
    const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
    await befriend(t, ana, ben);
    await befriend(t, ana, cat);
    const notionId = await makeNotion(ana, { invite: [ben, cat] });
    expect(await answer(ben, false)).toBeNull();
    expect(await checkInsFor(t, notionId)).toHaveLength(1);
    await ana.mutation(api.notions.close, { notionId });
    expect((await checkInsFor(t, notionId)).map((row) => row.userId)).toEqual([ana.id]);
    // Closing also clears the invite Cat never answered.
    expect(await cat.query(api.invites.mine, {})).toEqual([]);
  });

  test("someone who left before it closed is not a no-show, unless they came back", async () => {
    const t = setup();
    const [ana, ben, cy] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cy")];
    const notionId = await makeNotion(ana, { type: "public" });
    for (const who of [ben, cy]) {
      await who.mutation(api.notions.join, { notionId });
      await who.mutation(api.notions.leave, { notionId });
    }
    await cy.mutation(api.notions.join, { notionId });
    await ana.mutation(api.notions.close, { notionId });

    const rows = await checkInsFor(t, notionId);
    expect(rows.some((row) => row.userId === ben.id)).toBe(false);
    expect(rows.find((row) => row.userId === cy.id)?.state).toBe("no_show");
  });

  test("the room page knows about an unanswered invite, and only for the person invited", async () => {
    const t = setup();
    const [ana, ben, cy] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cy")];
    await befriend(t, ana, ben);
    const notionId = await makeNotion(ana, { invite: [ben] });
    const invited = async (who: Person) => (await who.query(api.notions.get, { notionId }))?.isInvited;
    expect(await invited(ben)).toBe(true);
    // Where and when a private plan is stays hidden from anyone else, even with its address.
    expect(await cy.query(api.notions.get, { notionId })).toBeNull();
    await answer(ben, false);
    expect(await ben.query(api.notions.get, { notionId })).toBeNull();
  });

  test("the same invite is never sent twice, even after a no or after leaving", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await befriend(t, ana, ben);
    const notionId = await makeNotion(ana);
    expect(await invite(ana, notionId, ben)).toBe("sent");
    expect(await invite(ana, notionId, ben)).toBe("already_invited");
    await answer(ben, false);
    expect(await invite(ana, notionId, ben)).toBe("already_invited");
    expect(await ben.query(api.invites.mine, {})).toEqual([]);

    const other = await makeNotion(ana, { invite: [ben] });
    await answer(ben, true);
    expect(await invite(ana, other, ben)).toBe("already_in");
    await ben.mutation(api.notions.leave, { notionId: other });
    expect(await invite(ana, other, ben)).toBe("already_invited");
  });

  test("the AI builder sends invites too, on behalf of whoever asked", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await raiseHand(t, ben);
    const notionId = await t.mutation(internal.notions.createInternal, {
      title: "Night market",
      blurb: "",
      mood: "food",
      placeName: "Chinatown",
      ...HERE,
      leaveInMinutes: 10,
      walkMinutes: 5,
      type: "private",
      origin: "ai",
      createdBy: ana.id,
      invitedUserIds: [ben.id, ana.id],
    });
    expect(await namesIn(t, notionId)).toEqual(["Ana"]);
    expect(await ana.query(api.notions.get, { notionId })).toMatchObject({ pendingInviteCount: 1 });
    expect(await ben.query(api.invites.mine, {})).toMatchObject([
      { sentBy: "helper", from: { name: "Ana" }, safetyNote: true },
    ]);
  });

  test("only the invited person can answer, and only once", async () => {
    const t = setup();
    const [ana, ben, eve] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Eve")];
    await befriend(t, ana, ben);
    const notionId = await makeNotion(ana, { invite: [ben] });
    const [{ _id: inviteId }] = await ben.query(api.invites.mine, {});
    await expect(eve.mutation(api.invites.respond, { inviteId, yes: true })).rejects.toThrow();
    await ben.mutation(api.invites.respond, { inviteId, yes: false });
    await ben.mutation(api.invites.respond, { inviteId, yes: false });
    await expect(ben.mutation(api.invites.respond, { inviteId, yes: true })).rejects.toThrow(/already/);
    expect(await namesIn(t, notionId)).toEqual(["Ana"]);
  });

  test("more people can be invited than fit; the last yes is refused and stays open", async () => {
    const t = setup();
    const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
    await befriend(t, ana, ben);
    await befriend(t, ana, cat);
    const notionId = await makeNotion(ana, { invite: [ben, cat], memberCap: 2 });
    await answer(ben, true);
    expect(await cat.query(api.invites.mine, {})).toMatchObject([{ refusal: "This plan is full." }]);
    await expect(answer(cat, true)).rejects.toThrow(/full/);
    expect(await namesIn(t, notionId)).toEqual(["Ana", "Ben"]);
    expect(await cat.query(api.invites.mine, {})).toHaveLength(1);
  });

  test("an invited person can come in by the private door or past approval", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await befriend(t, ana, ben);
    for (const options of [{}, { type: "public", requiresApproval: true }] as const) {
      const notionId = await makeNotion(ana, { ...options, invite: [ben] });
      expect(await ben.mutation(api.notions.join, { notionId })).toEqual({ status: "joined" });
      // That was the yes, so nothing is left waiting.
      expect(await ben.query(api.invites.mine, {})).toEqual([]);
    }
    const uninvited = await makeNotion(ana);
    await expect(ben.mutation(api.notions.join, { notionId: uninvited })).rejects.toThrow(/private/);
  });
});

describe("who may be invited", () => {
  test("strangers only while their hand is up and open to you", async () => {
    const t = setup();
    const [ana, open, down, closed] = [
      await person(t, "Ana"),
      await person(t, "Open"),
      await person(t, "Down"),
      await person(t, "Friends only"),
    ];
    await raiseHand(t, open);
    await raiseHand(t, down, { active: false });
    await raiseHand(t, closed, { openTo: "friends" });
    const notionId = await makeNotion(ana);
    expect(await invite(ana, notionId, open)).toBe("sent");
    expect(await invite(ana, notionId, down)).toBe("not_allowed");
    expect(await invite(ana, notionId, closed)).toBe("not_allowed");
    expect(await open.query(api.invites.mine, {})).toMatchObject([
      { safetyNote: true, from: { name: "Ana" }, memberNames: ["Ana"], sentBy: "person" },
    ]);
  });

  test("friends at any time, without the safety note", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await befriend(t, ana, ben);
    expect(await invite(ana, await makeNotion(ana), ben)).toBe("sent");
    expect(await ben.query(api.invites.mine, {})).toMatchObject([{ safetyNote: false }]);
  });

  test("nobody outside the Notion can invite people to it", async () => {
    const t = setup();
    const [ana, ben, eve] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Eve")];
    await befriend(t, eve, ben);
    const notionId = await makeNotion(ana, { type: "public" });
    await expect(invite(eve, notionId, ben)).rejects.toThrow(/not a member/);
  });

  test("never someone under 18 into a plan with a stranger, by a friend or a stranger", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    const stranger = await person(t, "Stranger");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(14) });
    await befriend(t, ana, kid);
    await raiseHand(t, kid);
    const notionId = await makeNotion(ana);
    await stranger.mutation(api.notions.joinByInvite, {
      code: (await ana.query(api.notions.lobby, { notionId }))!.inviteCode!,
    });
    expect(await invite(ana, notionId, kid)).toBe("not_allowed");
    expect(await invite(stranger, notionId, kid)).toBe("not_allowed");
    // The same answer a hand that is down gives, so it reveals nothing.
    expect(await invite(stranger, notionId, await person(t, "Adult"))).toBe("not_allowed");
  });

  test("an invite goes stale if a stranger joins before someone under 18 answers", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(14) });
    await befriend(t, ana, kid);
    const notionId = await makeNotion(ana, { type: "public", invite: [kid] });
    await (await person(t, "Stranger")).mutation(api.notions.join, { notionId });
    expect(await kid.query(api.invites.mine, {})).toMatchObject([
      { refusal: "This plan is only open to friends of everyone in it.", memberNames: [] },
    ]);
    await expect(answer(kid, true)).rejects.toThrow(/friends of everyone/);
    expect(await namesIn(t, notionId)).toEqual(["Ana", "Stranger"]);
  });

  test("a lobby robot needs a raised hand open to everyone already in", async () => {
    const t = setup();
    const robot = await person(t, "Robot", { isRobot: true, birthDate: null });
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await befriend(t, ana, ben);
    const notionId = await makeNotion(ana);
    const robotInvites = (to: Person) =>
      t.run((ctx) =>
        sendInvite(ctx, {
          notionId,
          fromUserId: robot.id,
          toUserId: to.id,
          sentBy: "robot",
          reason: "You both like dumplings",
          sponsored: true,
        }),
      );
    expect(await robotInvites(ben)).toBe("not_allowed"); // no hand up
    await raiseHand(t, ben, { openTo: "friends" });
    expect(await robotInvites(ben)).toBe("sent");
    expect(await ben.query(api.invites.mine, {})).toMatchObject([
      { sentBy: "robot", sponsored: true, reason: "You both like dumplings", safetyNote: false },
    ]);

    const cat = await person(t, "Cat");
    await raiseHand(t, cat, { openTo: "friends" });
    expect(await robotInvites(cat)).toBe("not_allowed"); // Ana is a stranger to Cat
  });
});

describe("notices", () => {
  test("are counted until read, and invites until answered", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await befriend(t, ana, ben);
    await t.run((ctx) => notify(ctx, { userId: ben.id, kind: "general", text: "Hello" }));
    await makeNotion(ana, { invite: [ben] });
    expect(await ben.query(api.notifications.unreadCount, {})).toBe(2);
    await ben.mutation(api.notifications.markAllRead, {});
    expect(await ben.query(api.notifications.unreadCount, {})).toBe(1);
    expect(await ben.query(api.notifications.list, {})).toMatchObject([{ text: "Hello", read: true }]);
    await answer(ben, false);
    expect(await ben.query(api.notifications.unreadCount, {})).toBe(0);
    expect(await ana.query(api.notifications.list, {})).toEqual([]);
  });

  test("never cross a block, and only link inside Rally", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await ben.mutation(api.friends.block, { userId: ana.id });
    const send = (link: string, fromUserId?: Id<"users">) =>
      t.run((ctx) => notify(ctx, { userId: ben.id, kind: "general", text: "Hi", link, fromUserId }));
    expect(await send("/friends", ana.id)).toBeNull();
    await expect(send("https://example.com")).rejects.toThrow(/inside Rally/);
    await expect(send("//example.com")).rejects.toThrow(/inside Rally/);
  });
});
