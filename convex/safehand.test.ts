import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { ASK_MS } from "../lib/safehand";
import { befriend, HERE, makeNotion, person, Person, setup, T } from "./test.setup";

const MINUTE = 60_000;
const START = new Date("2026-07-01T18:00:00Z").getTime();

// Scheduled functions wait on the fake clock, so a test decides exactly when, how
// often and whether the timer runs. `Date.now()` on the server follows it too.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

type Options = Partial<Pick<Doc<"safehands">, "trigger" | "area" | "level" | "sendLocation" | "sendPlan" | "message" | "notionId">>;

async function create(owner: Person, contact: Person, options: Options = {}) {
  return await owner.mutation(api.safehand.create, {
    contactId: contact.id,
    trigger: "button",
    level: "distress",
    sendLocation: false,
    sendPlan: false,
    ...options,
  });
}

async function world(options: Options = {}) {
  const t = setup();
  const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
  await befriend(t, ana, ben);
  await befriend(t, ana, cat);
  const safehandId = await create(ana, ben, options);
  return { t, ana, ben, cat, safehandId };
}

async function armed(options: Options = {}, minutes = 10) {
  const w = await world(options);
  await w.ben.mutation(api.safehand.answer, { safehandId: w.safehandId, agree: true });
  await arm(w.ana, w.safehandId, minutes);
  return w;
}

const arm = (who: Person, safehandId: Id<"safehands">, minutes: number, location?: { lat: number; lng: number; at: number }) =>
  who.mutation(api.safehand.arm, {
    safehandId,
    dueAt: Date.now() + minutes * MINUTE,
    location,
    acceptNoAlerts: true,
  });

/** Moves the clock without letting any timer run, as if the server had missed them. */
const jump = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE);
/** Every waiting timer is lost, and the server only comes back after this long. */
function loseTimers(minutes: number) {
  const now = Date.now(); // Clearing the fake timers also turns their clock back.
  vi.clearAllTimers();
  vi.setSystemTime(now + minutes * MINUTE);
}
const tick = (t: T, safehandId: Id<"safehands">) => t.mutation(internal.safehand.tick, { safehandId });
/** Lets everything due in this time run, as the real scheduler would. */
async function pass(t: T, ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await t.finishInProgressScheduledFunctions();
}
const row = (t: T, id: Id<"safehands">) => t.run((ctx) => ctx.db.get(id));
const incidents = (t: T) => t.run((ctx) => ctx.db.query("safehandIncidents").collect());
const texts = async (who: Person) =>
  (await who.query(api.notifications.list, {})).map((notice) => notice.text);
const count = async (who: Person, part: string) =>
  (await texts(who)).filter((text) => text.includes(part)).length;

describe("the contact agrees first", () => {
  test("it cannot be turned on until they do", async () => {
    const { t, ana, ben, safehandId } = await world();
    expect(await texts(ben)).toEqual(["Ana asks if you’ll be their safehand contact."]);
    await expect(arm(ana, safehandId, 10)).rejects.toThrow(/has to agree/);

    // Only the contact can answer.
    await expect(
      ana.mutation(api.safehand.answer, { safehandId, agree: true }),
    ).rejects.toThrow(/no longer open/);

    await ben.mutation(api.safehand.answer, { safehandId, agree: true });
    expect(await count(ana, "Ben agreed")).toBe(1);
    await arm(ana, safehandId, 10);
    expect((await row(t, safehandId))?.state).toBe("armed");
  });

  test("a no means it stays off", async () => {
    const { ana, ben, safehandId } = await world();
    await ben.mutation(api.safehand.answer, { safehandId, agree: false });
    expect(await count(ana, "Ben can’t be your safehand contact")).toBe(1);
    await expect(arm(ana, safehandId, 10)).rejects.toThrow(/has to agree/);
  });

  test("a stranger cannot be a contact, and nobody else can touch it", async () => {
    const { t, ana, cat, safehandId } = await world();
    const dan = await person(t, "Dan");
    await expect(create(ana, dan)).rejects.toThrow(/one of your friends/);
    await expect(create(ana, ana)).rejects.toThrow(/one of your friends/);
    await expect(arm(cat, safehandId, 10)).rejects.toThrow(/gone/);
    await expect(cat.mutation(api.safehand.cancel, { safehandId })).rejects.toThrow(/gone/);
    expect(await cat.query(api.safehand.mine, {})).toEqual([]);
  });

  test("a new contact, or going up to distress, has to be agreed to again", async () => {
    const { t, ana, ben, cat, safehandId } = await world({ level: "alert" });
    await ben.mutation(api.safehand.answer, { safehandId, agree: true });
    const same = { trigger: "button", sendLocation: false, sendPlan: false } as const;
    const change = (contact: Person, level: "alert" | "distress", message?: string) =>
      ana.mutation(api.safehand.update, { safehandId, ...same, contactId: contact.id, level, message });

    await change(ben, "alert", "back by six");
    expect((await row(t, safehandId))?.contactState).toBe("agreed");
    await change(ben, "distress");
    expect((await row(t, safehandId))?.contactState).toBe("asked");
    await ben.mutation(api.safehand.answer, { safehandId, agree: true });
    await change(cat, "distress");
    expect((await row(t, safehandId))?.contactState).toBe("asked");
    await expect(
      ben.mutation(api.safehand.answer, { safehandId, agree: true }),
    ).rejects.toThrow(/no longer open/);
  });

  test("someone with no working alerts has to be accepted knowingly", async () => {
    const { ana, ben, safehandId } = await world();
    await ben.mutation(api.safehand.answer, { safehandId, agree: true });
    await expect(
      ana.mutation(api.safehand.arm, {
        safehandId,
        dueAt: Date.now() + 10 * MINUTE,
        acceptNoAlerts: false,
      }),
    ).rejects.toThrow(/no working alerts/);
  });
});

describe("the timer", () => {
  test("by itself: it asks, waits, then tells the contact once", async () => {
    const { t, ana, ben, safehandId } = await armed({ message: "Ring the ranger" });
    await pass(t, 9 * MINUTE);
    expect((await row(t, safehandId))?.state).toBe("armed");

    await pass(t, MINUTE + 1000);
    expect((await row(t, safehandId))?.state).toBe("asking");
    expect((await ana.query(api.safehand.attention, {})).asking).toMatchObject([
      { _id: safehandId, contactName: "Ben" },
    ]);
    expect(await count(ana, "Are you okay?")).toBe(1);
    expect(await count(ben, "safehand went off")).toBe(0);

    await pass(t, ASK_MS);
    expect((await row(t, safehandId))?.state).toBe("set_off");
    expect(await count(ben, "Ana may need help. Their safehand went off")).toBe(1);
    expect(await count(ana, "sent Ben your message")).toBe(1);
    const [incident] = await incidents(t);
    expect(incident).toMatchObject({ message: "Ring the ranger", level: "distress" });
    expect((await ben.query(api.safehand.attention, {})).unseen).toMatchObject([{ name: "Ana" }]);
  });

  test("answering in time stops it for good", async () => {
    const { t, ana, ben, safehandId } = await armed();
    await pass(t, 10 * MINUTE + 1000);
    expect((await row(t, safehandId))?.state).toBe("asking");
    expect(await ana.mutation(api.safehand.imSafe, { safehandId })).toBe("stopped");
    await pass(t, 60 * MINUTE);
    expect((await row(t, safehandId))?.state).toBe("safe");
    expect(await count(ben, "went off")).toBe(0);
    expect(await incidents(t)).toEqual([]);
  });

  test("running twice asks once and tells once", async () => {
    const { t, ana, ben, safehandId } = await armed();
    jump(10);
    await Promise.all([tick(t, safehandId), tick(t, safehandId)]);
    await tick(t, safehandId);
    expect(await count(ana, "Are you okay?")).toBe(1);
    expect((await row(t, safehandId))?.state).toBe("asking");

    jump(5);
    await Promise.all([tick(t, safehandId), tick(t, safehandId)]);
    await tick(t, safehandId);
    await t.mutation(internal.safehand.sweep, {});
    await pass(t, 1000);
    expect(await count(ben, "went off")).toBe(1);
    expect(await incidents(t)).toHaveLength(1);
  });

  test("running early does nothing", async () => {
    const { t, safehandId } = await armed();
    jump(9.9);
    await tick(t, safehandId);
    expect((await row(t, safehandId))?.state).toBe("armed");
  });

  test("the safety check catches both missed steps, and still asks first", async () => {
    const { t, ana, ben, safehandId } = await armed();
    loseTimers(190);
    await t.mutation(internal.safehand.sweep, {});
    await pass(t, 1000);
    expect((await row(t, safehandId))?.state).toBe("asking");
    expect(await count(ben, "went off")).toBe(0);
    // The full time to answer, counted from when it was asked.
    expect((await row(t, safehandId))?.askUntil).toBeGreaterThanOrEqual(Date.now() + ASK_MS - 2000);

    loseTimers(4);
    await t.mutation(internal.safehand.sweep, {});
    await pass(t, 0);
    expect(await count(ben, "went off")).toBe(0);
    jump(2);
    await t.mutation(internal.safehand.sweep, {});
    await pass(t, 1000);
    expect(await count(ben, "went off")).toBe(1);
    expect(await count(ana, "Are you okay?")).toBe(1);
  });

  test("the safety check leaves alone what is not due, or is off", async () => {
    const { t, ana, safehandId } = await armed();
    await t.mutation(internal.safehand.sweep, {});
    await pass(t, 0);
    expect((await row(t, safehandId))?.state).toBe("armed");
    await ana.mutation(api.safehand.cancel, { safehandId });
    jump(60);
    await t.mutation(internal.safehand.sweep, {});
    await pass(t, 0);
    expect((await row(t, safehandId))?.state).toBe("cancelled");
  });
});

describe("changing your mind at the last moment", () => {
  const more = (who: Person, safehandId: Id<"safehands">, minutes: number) =>
    who.mutation(api.safehand.extend, { safehandId, dueAt: Date.now() + minutes * MINUTE });

  test("more time beats the old timer, before it is due and while it asks", async () => {
    const { t, ana, ben, safehandId } = await armed();
    jump(9.99);
    await more(ana, safehandId, 30);
    // The first timer still runs, and finds it has nothing to do.
    await pass(t, 2 * MINUTE);
    expect((await row(t, safehandId))?.state).toBe("armed");

    await pass(t, 28 * MINUTE + 1000);
    expect((await row(t, safehandId))?.state).toBe("asking");
    await pass(t, ASK_MS - 5000);
    await more(ana, safehandId, 15);
    await pass(t, 10 * MINUTE);
    expect((await row(t, safehandId))?.state).toBe("armed");
    expect(await count(ben, "went off")).toBe(0);

    await pass(t, 5 * MINUTE + 1000);
    expect((await row(t, safehandId))?.state).toBe("asking");
    await pass(t, ASK_MS);
    expect(await count(ben, "went off")).toBe(1);
  });

  test("a cancel just in time counts, and just too late says so", async () => {
    const { t, ana, ben, safehandId } = await armed();
    jump(10);
    await tick(t, safehandId);
    jump(4.99);
    await ana.mutation(api.safehand.cancel, { safehandId });
    jump(1);
    await tick(t, safehandId);
    expect(await count(ben, "went off")).toBe(0);

    await arm(ana, safehandId, 10);
    jump(10);
    await tick(t, safehandId);
    jump(5);
    await tick(t, safehandId);
    await expect(ana.mutation(api.safehand.cancel, { safehandId })).rejects.toThrow(/already gone off/);
    await expect(more(ana, safehandId, 30)).rejects.toThrow(/already gone off/);
    // "I'm safe" a moment too late still does what it means.
    expect(await ana.mutation(api.safehand.imSafe, { safehandId })).toBe("contact_told");
    expect(await count(ben, "Ana says they’re fine")).toBe(1);
    expect((await row(t, safehandId))?.state).toBe("safe");
  });

  test("a time that has passed, or is too far off, is refused", async () => {
    const { ana, safehandId } = await armed();
    await expect(more(ana, safehandId, -1)).rejects.toThrow(/still ahead/);
    await expect(more(ana, safehandId, NaN)).rejects.toThrow(/still ahead/);
    await expect(more(ana, safehandId, 15 * 24 * 60)).rejects.toThrow(/14 days/);
  });
});

describe("back in an area", () => {
  const area = { ...HERE, radiusMeters: 500, label: "The car park" };

  test("only a location inside it counts", async () => {
    const { t, ana, safehandId } = await armed({ trigger: "area", area, sendLocation: true });
    const away = { lat: HERE.lat + 0.02, lng: HERE.lng, at: Date.now() };
    const far = await ana.mutation(api.safehand.confirmBack, { safehandId, location: away });
    expect(far.back).toBe(false);
    expect(far.distanceMeters).toBeGreaterThan(2000);
    // It stays on, and now knows where they last were.
    expect(await row(t, safehandId)).toMatchObject({ state: "armed", lastLocation: away });

    const back = await ana.mutation(api.safehand.confirmBack, {
      safehandId,
      location: { ...HERE, at: Date.now() },
    });
    expect(back.back).toBe(true);
    expect((await row(t, safehandId))?.state).toBe("safe");
    expect((await row(t, safehandId))?.lastLocation).toBeUndefined();
  });

  test("it needs an area", async () => {
    const { ana, ben } = await world();
    await expect(create(ana, ben, { trigger: "area" })).rejects.toThrow(/Choose the area/);
  });
});

describe("losing the contact", () => {
  const ways: [string, (w: Awaited<ReturnType<typeof armed>>) => Promise<unknown>][] = [
    ["they withdraw", (w) => w.ben.mutation(api.safehand.withdraw, { safehandId: w.safehandId })],
    ["they remove you", (w) => w.ben.mutation(api.friends.remove, { userId: w.ana.id })],
    ["you remove them", (w) => w.ana.mutation(api.friends.remove, { userId: w.ben.id })],
    ["they block you", (w) => w.ben.mutation(api.friends.block, { userId: w.ana.id })],
    ["you block them", (w) => w.ana.mutation(api.friends.block, { userId: w.ben.id })],
  ];
  test.each(ways)("%s: you are told at once, and it is off", async (_, lose) => {
    const w = await armed();
    await lose(w);
    expect(await count(w.ana, "OFF and no longer protects you: Ben is no longer your contact")).toBe(1);
    expect(await row(w.t, w.safehandId)).toMatchObject({ state: "set_up", contactState: "declined" });
    await pass(w.t, 60 * MINUTE);
    expect(await count(w.ben, "went off")).toBe(0);
    await expect(arm(w.ana, w.safehandId, 10)).rejects.toThrow(/has to agree/);
  });

  test("also while it is asking, and only for that contact", async () => {
    const w = await armed();
    const other = await create(w.ana, w.cat);
    await w.cat.mutation(api.safehand.answer, { safehandId: other, agree: true });
    await arm(w.ana, other, 60);
    await pass(w.t, 10 * MINUTE + 1000);
    await w.ben.mutation(api.friends.block, { userId: w.ana.id });
    expect((await row(w.t, w.safehandId))?.state).toBe("set_up");
    expect((await row(w.t, other))?.state).toBe("armed");
  });

  test("if the friendship ended unnoticed, nothing is sent and you are told", async () => {
    const { t, ana, ben, safehandId } = await armed();
    await t.run(async (ctx) => {
      for (const f of await ctx.db.query("friendships").collect()) await ctx.db.delete(f._id);
    });
    await pass(t, 10 * MINUTE + 1000);
    await pass(t, ASK_MS);
    expect(await incidents(t)).toEqual([]);
    expect(await count(ben, "went off")).toBe(0);
    expect(await count(ana, "no longer protects you")).toBe(1);
    expect((await row(t, safehandId))?.state).toBe("set_up");
  });
});

describe("incidents", () => {
  async function wentOff() {
    const t = setup();
    const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
    await befriend(t, ana, ben);
    await befriend(t, ana, cat);
    const notionId = await makeNotion(ana, { title: "Mount Doug" });
    await ana.mutation(api.tripPlanner.addItem, { notionId, label: "Summit", timeLabel: "3 pm" });
    const safehandId = await create(ana, ben, {
      notionId,
      sendPlan: true,
      sendLocation: true,
      message: "Try my sister too",
    });
    await ben.mutation(api.safehand.answer, { safehandId, agree: true });
    const readAt = Date.now() - 2 * MINUTE;
    await arm(ana, safehandId, 10, { ...HERE, at: readAt });
    const [before] = await ana.query(api.safehand.mine, { notionId });
    await pass(t, 10 * MINUTE + 1000);
    await pass(t, ASK_MS);
    const [incident] = await incidents(t);
    return { t, ana, ben, cat, notionId, safehandId, readAt, before, incidentId: incident._id };
  }

  test("the contact gets exactly what the person was shown", async () => {
    const { ben, before, incidentId, readAt } = await wentOff();
    const got = await ben.query(api.safehand.incident, { incidentId });
    expect(got).toMatchObject(before.willSend);
    expect(got).toMatchObject({
      isMine: false,
      message: "Try my sister too",
      location: { ...HERE, at: readAt },
      plan: { title: "Mount Doug", placeName: "Chinatown", stops: [{ label: "Summit", timeLabel: "3 pm" }] },
    });
    // Whether Ben's alerts work is told to Ana, not shown on Ben's copy.
    expect(got?.alert).toBeNull();
  });

  test("later edits do not change the record", async () => {
    const { t, ana, notionId, incidentId } = await wentOff();
    await t.run((ctx) => ctx.db.patch(notionId, { title: "Somewhere else" }));
    expect((await ana.query(api.safehand.incident, { incidentId }))?.plan?.title).toBe("Mount Doug");
  });

  test("only the two of them can read it", async () => {
    const { t, ana, ben, cat, notionId, incidentId } = await wentOff();
    const dan = await person(t, "Dan");
    // Cat is a friend and in the plan, and still has no business reading it.
    await cat.mutation(api.invites.send, { notionId, toUserIds: [] }).catch(() => null);
    for (const who of [cat, dan]) {
      expect(await who.query(api.safehand.incident, { incidentId })).toBeNull();
      expect(await who.query(api.safehand.log, {})).toEqual([]);
      await expect(who.mutation(api.safehand.markSeen, { incidentId })).rejects.toThrow(/gone/);
      await expect(who.mutation(api.safehand.imFine, { incidentId })).rejects.toThrow(/gone/);
    }
    await expect(t.query(api.safehand.incident, { incidentId })).rejects.toThrow(/Not signed in/);
    expect(await ana.query(api.safehand.incident, { incidentId: "nonsense" })).toBeNull();
    // Ben cannot say Ana is fine, and Ana cannot say Ben saw it.
    await expect(ben.mutation(api.safehand.imFine, { incidentId })).rejects.toThrow(/gone/);
    await expect(ana.mutation(api.safehand.markSeen, { incidentId })).rejects.toThrow(/gone/);

    expect(await ben.query(api.safehand.log, {})).toHaveLength(1);
    await ana.mutation(api.friends.block, { userId: ben.id });
    expect(await ben.query(api.safehand.incident, { incidentId })).toBeNull();
    expect(await ben.query(api.safehand.log, {})).toEqual([]);
    expect(await ana.query(api.safehand.log, {})).toHaveLength(1);
  });

  test("seen, then fine: each is told once, and the location stops being shared", async () => {
    const { t, ana, ben, safehandId, incidentId } = await wentOff();
    await ben.mutation(api.safehand.markSeen, { incidentId });
    await ben.mutation(api.safehand.markSeen, { incidentId });
    expect(await count(ana, "Ben has seen your safehand message")).toBe(1);
    expect((await ben.query(api.safehand.attention, {})).unseen).toEqual([]);

    await expect(arm(ana, safehandId, 10)).rejects.toThrow(/Say you’re fine/);
    await ana.mutation(api.safehand.imFine, { incidentId });
    await ana.mutation(api.safehand.imFine, { incidentId });
    expect(await count(ben, "Ana says they’re fine")).toBe(1);
    expect((await ben.query(api.safehand.incident, { incidentId }))?.location).toBeUndefined();
    expect((await ana.query(api.safehand.incident, { incidentId }))?.location).toBeDefined();

    // It can be used again, and the next incident is its own.
    await arm(ana, safehandId, 10);
    await pass(t, 10 * MINUTE + 1000);
    await pass(t, ASK_MS);
    expect(await incidents(t)).toHaveLength(2);
    expect(await count(ben, "may need help")).toBe(2);
  });

  test("a location is only kept if they chose to send it, and never dated in the future", async () => {
    const { t, ana, ben, safehandId } = await world();
    await ben.mutation(api.safehand.answer, { safehandId, agree: true });
    await arm(ana, safehandId, 10, { ...HERE, at: Date.now() });
    expect((await row(t, safehandId))?.lastLocation).toBeUndefined();
    await expect(
      ana.mutation(api.safehand.updateLocation, { safehandId, location: { ...HERE, at: 0 } }),
    ).rejects.toThrow(/isn’t keeping/);

    const second = await create(ana, ben, { sendLocation: true });
    await ben.mutation(api.safehand.answer, { safehandId: second, agree: true });
    await arm(ana, second, 10, { ...HERE, at: Date.now() + 60 * MINUTE });
    expect((await row(t, second))?.lastLocation?.at).toBeLessThan(Date.now() + 1000);
  });

  test("someone who left the plan does not send it", async () => {
    const { t, ana, ben } = await world();
    const eve = await person(t, "Eve");
    const notionId = await makeNotion(eve, { type: "public" });
    await ana.mutation(api.notions.join, { notionId });
    const safehandId = await create(ana, ben, { notionId, sendPlan: true });
    const sent = async () =>
      (await ana.query(api.safehand.mine, {})).find((s) => s._id === safehandId)?.willSend.plan;
    expect(await sent()).toBeDefined();
    await ana.mutation(api.notions.leave, { notionId });
    expect(await sent()).toBeUndefined();
    await expect(create(ben, ana, { notionId })).rejects.toThrow(/not a member/);
  });
});
