import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { befriend, bornYearsAgo, makeNotion, person, Person, setup } from "./test.setup";

const names = (users: { name: string }[]) => users.map((u) => u.name);
const friendsOf = async (who: Person) => names((await who.query(api.friends.list, {})).friends);

async function linkOf(who: Person) {
  return await who.mutation(api.friends.makeCode, {});
}

describe("becoming friends", () => {
  test("by friend link: ask, then accept", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    const code = await linkOf(ana);
    expect(await ben.query(api.friends.byCode, { code })).toMatchObject({
      user: { name: "Ana" },
      relation: "none",
    });
    expect(await ben.mutation(api.friends.requestByCode, { code })).toBe("sent");
    expect(await friendsOf(ben)).toEqual([]);
    expect(names((await ana.query(api.friends.list, {})).received)).toEqual(["Ben"]);

    await ana.mutation(api.friends.accept, { userId: ben.id });
    expect(await friendsOf(ana)).toEqual(["Ben"]);
    expect(await friendsOf(ben)).toEqual(["Ana"]);

    // Each was told, once.
    expect((await ana.query(api.notifications.list, {})).map((n) => n.text)).toEqual([
      "Ben wants to be friends.",
    ]);
    expect((await ben.query(api.notifications.list, {})).map((n) => n.text)).toEqual([
      "Ana is now your friend.",
    ]);
  });

  test("a code still works when typed with dashes and small letters", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    const code = (await linkOf(ana)).toLowerCase().replace(/(.{4})/g, "$1-");
    expect(await ben.mutation(api.friends.requestByCode, { code })).toBe("sent");
  });

  test("replacing the link kills the old one", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    const old = await linkOf(ana);
    expect(await linkOf(ana)).toBe(old);
    await ana.mutation(api.friends.makeCode, { replace: true });
    expect(await ben.query(api.friends.byCode, { code: old })).toBeNull();
    await expect(ben.mutation(api.friends.requestByCode, { code: old })).rejects.toThrow();
    // An empty code must not match people who never made one.
    expect(await ben.query(api.friends.byCode, { code: "" })).toBeNull();
  });

  test("asking twice sends one request, and asking back accepts it", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    const code = await linkOf(ana);
    await ben.mutation(api.friends.requestByCode, { code });
    await ben.mutation(api.friends.requestByCode, { code });
    expect(await ana.query(api.notifications.list, {})).toHaveLength(1);
    expect(await ana.mutation(api.friends.request, { userId: ben.id })).toBe("friends");
    expect(await friendsOf(ana)).toEqual(["Ben"]);
  });

  test("a declined person is not told, and cannot ask again", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    const code = await linkOf(ana);
    await ben.mutation(api.friends.requestByCode, { code });
    await ana.mutation(api.friends.decline, { userId: ben.id });
    expect(await ben.mutation(api.friends.requestByCode, { code })).toBe("sent");
    expect(names((await ben.query(api.friends.list, {})).sent)).toEqual(["Ana"]);
    expect((await ana.query(api.friends.list, {})).received).toEqual([]);
    expect(await ana.query(api.notifications.list, {})).toHaveLength(1);
    expect(await friendsOf(ben)).toEqual([]);
  });

  test("nobody can accept a request for someone else, or their own", async () => {
    const t = setup();
    const [ana, ben, eve] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Eve")];
    await ben.mutation(api.friends.requestByCode, { code: await linkOf(ana) });
    await expect(ben.mutation(api.friends.accept, { userId: ana.id })).rejects.toThrow();
    await expect(eve.mutation(api.friends.accept, { userId: ben.id })).rejects.toThrow();
    expect(await friendsOf(ben)).toEqual([]);
  });

  test("without a link, only people who shared a Notion can ask", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await expect(ben.mutation(api.friends.request, { userId: ana.id })).rejects.toThrow(/Notion you share/);
    const notionId = await makeNotion(ana, { type: "public" });
    await ben.mutation(api.notions.join, { notionId });
    expect(await ben.query(api.friends.met, {})).toMatchObject([
      { user: { name: "Ana" }, notionTitle: "Dumpling run" },
    ]);
    expect(await ben.mutation(api.friends.request, { userId: ana.id })).toBe("sent");
    // Now listed as a sent request instead, not twice.
    expect(await ben.query(api.friends.met, {})).toEqual([]);
  });

  test("a stranger cannot reach someone under 18 through an old shared Notion", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const notionId = await makeNotion(ana);
    await t.run((ctx) =>
      ctx.db.insert("members", { notionId, userId: kid.id, role: "member", joinedAt: 0 }),
    );
    expect(await ana.query(api.friends.met, {})).toEqual([]);
    await expect(ana.mutation(api.friends.request, { userId: kid.id })).rejects.toThrow();
    // Their own friend link still works: they chose who to give it to.
    expect(await ana.mutation(api.friends.requestByCode, { code: await linkOf(kid) })).toBe("sent");
  });

  test("either friend can end it, and ask again later", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await befriend(t, ana, ben);
    await ben.mutation(api.friends.remove, { userId: ana.id });
    expect(await friendsOf(ana)).toEqual([]);
    expect(await ben.mutation(api.friends.requestByCode, { code: await linkOf(ana) })).toBe("sent");
  });
});

describe("blocking", () => {
  test("ends the friendship, takes back invites, and says which plans are shared", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await befriend(t, ana, ben);
    const shared = await makeNotion(ana, { invite: [ben], title: "Shared" });
    const [invite] = await ben.query(api.invites.mine, {});
    await ben.mutation(api.invites.respond, { inviteId: invite._id, yes: true });
    await makeNotion(ana, { invite: [ben], title: "Not answered" });
    expect(await ben.query(api.invites.mine, {})).toHaveLength(1);

    expect(await ben.mutation(api.friends.block, { userId: ana.id })).toEqual([
      { notionId: shared, title: "Shared" },
    ]);
    expect(await friendsOf(ana)).toEqual([]);
    expect(await ben.query(api.invites.mine, {})).toEqual([]);
    expect(await ben.query(api.notifications.unreadCount, {})).toBe(0);
  });

  test("works in both directions, and only the blocker can see or undo it", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    const [anaLink, benLink] = [await linkOf(ana), await linkOf(ben)];
    await ana.mutation(api.friends.block, { userId: ben.id });
    await ana.mutation(api.friends.block, { userId: ben.id });

    expect(await ben.query(api.friends.byCode, { code: anaLink })).toBeNull();
    expect(await ana.query(api.friends.byCode, { code: benLink })).toBeNull();
    await expect(ben.mutation(api.friends.requestByCode, { code: anaLink })).rejects.toThrow();
    expect(await ben.query(api.users.get, { userId: ana.id })).toBeNull();

    expect(await ben.query(api.friends.listBlocked, {})).toEqual([]);
    await ben.mutation(api.friends.unblock, { userId: ana.id });
    expect(await ben.query(api.friends.byCode, { code: anaLink })).toBeNull();

    expect(names(await ana.query(api.friends.listBlocked, {}))).toEqual(["Ben"]);
    await ana.mutation(api.friends.unblock, { userId: ben.id });
    expect(await ben.query(api.friends.byCode, { code: anaLink })).toMatchObject({ relation: "none" });
  });

  test("hides what the blocked person already sent", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await ben.mutation(api.friends.requestByCode, { code: await linkOf(ana) });
    await ana.mutation(api.friends.block, { userId: ben.id });
    expect((await ana.query(api.friends.list, {})).received).toEqual([]);
    expect(await ana.query(api.notifications.list, {})).toEqual([]);
    expect(await ana.query(api.notifications.unreadCount, {})).toBe(0);
  });
});

describe("the profile", () => {
  test("a birth date is only ever returned to its owner", async () => {
    const t = setup();
    const birthDate = bornYearsAgo(30);
    const ana = await person(t, "Ana", { birthDate, email: "ana@rally.test" });
    const ben = await person(t, "Ben");
    await befriend(t, ana, ben);
    const code = await linkOf(ana);
    const notionId = await makeNotion(ana, { type: "public", invite: [ben] });
    const here = { lat: 48.4284, lng: -123.3656, radiusMeters: 5000 };
    const inviteQueries = [await ben.query(api.invites.mine, {})];
    await ben.mutation(api.notions.join, { notionId });

    const everything = JSON.stringify([
      inviteQueries,
      await ben.query(api.users.get, { userId: ana.id }),
      await ben.query(api.friends.list, {}),
      await ben.query(api.friends.met, {}),
      await ben.query(api.friends.byCode, { code }),
      await ben.query(api.notions.get, { notionId }),
      await ben.query(api.notions.open, here),
      await ben.query(api.checkins.listForNotion, { notionId }),
      await ben.query(api.invites.friendsFor, { notionId }),
      await ben.query(api.notifications.list, {}),
    ]);
    expect(everything).toContain("Ana");
    expect(everything).not.toContain(birthDate);
    expect(everything).not.toContain("birthDate");
    expect(everything).not.toContain("allowPastActivity");
    expect(everything).not.toContain("friendCode");
    expect(await ana.query(api.users.me, {})).toMatchObject({ birthDate });
  });

  test("someone under 18 cannot become an adult by editing", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: null });
    await expect(kid.mutation(api.users.setBirthDate, { birthDate: "2010-02-31" })).rejects.toThrow();
    await kid.mutation(api.users.setBirthDate, { birthDate: bornYearsAgo(15) });
    await kid.mutation(api.users.setBirthDate, { birthDate: bornYearsAgo(16) });
    await expect(
      kid.mutation(api.users.setBirthDate, { birthDate: bornYearsAgo(40) }),
    ).rejects.toThrow(/under 18/);
  });

  test("past activity is off until its owner turns it on", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    expect(await ana.query(api.users.me, {})).toMatchObject({ allowPastActivity: false });
    await ana.mutation(api.users.setAllowPastActivity, { allow: true });
    expect(await ana.query(api.users.me, {})).toMatchObject({ allowPastActivity: true });
  });
});
