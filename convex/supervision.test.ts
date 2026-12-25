import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { HOME_SAFE_WINDOW_MS, LOCATION_KEPT_MS, NO_END_TIME_MS } from "./supervision";
import { befriend, HERE, makeNotion, person, Person, setup, T } from "./test.setup";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SPOT = { lat: 48.43, lng: -123.36 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T18:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

/** Lets time pass, running whatever the server had scheduled on the way. */
async function pass(t: T, ms: number, step = MINUTE) {
  // A second extra: a job is run just after its moment, not on it.
  for (let left = ms + 1000; left > 0; left -= step) {
    vi.advanceTimersByTime(Math.min(step, left));
    await t.finishInProgressScheduledFunctions();
  }
}

/** Ana (supervised) and Ben (supervisor) are friends; Cat is in the plan; Dan is nobody. */
async function scene() {
  const t = setup();
  const ana = await person(t, "Ana Smith");
  const ben = await person(t, "Ben");
  const cat = await person(t, "Cat Jones");
  const dan = await person(t, "Dan");
  await befriend(t, ana, ben);
  await befriend(t, ana, cat);
  const notionId = await makeNotion(ana, { invite: [cat] });
  const [invite] = await cat.query(api.invites.mine, {});
  await cat.mutation(api.invites.respond, { inviteId: invite._id, yes: true });
  return { t, ana, ben, cat, dan, notionId };
}
type Scene = Awaited<ReturnType<typeof scene>>;

async function started(s: Scene, who = s.ana, by = s.ben) {
  const supervisionId = await who.mutation(api.supervision.ask, {
    notionId: s.notionId,
    supervisorId: by.id,
  });
  await by.mutation(api.supervision.answer, { supervisionId, yes: true });
  await who.mutation(api.supervision.start, { supervisionId });
  return supervisionId;
}

async function notices(who: Person) {
  const all = await who.query(api.notifications.list, {});
  return all.filter((n) => n.kind === "supervision").map((n) => n.text).reverse();
}
const view = (who: Person, supervisionId: Id<"supervisions">) =>
  who.query(api.supervision.get, { supervisionId });
const setPlan = (s: Scene, patch: { startsAt?: number; endsAt?: number }) =>
  s.t.run((ctx) => ctx.db.patch(s.notionId, patch));
const share = (who: Person, supervisionId: Id<"supervisions">, on = true) =>
  who.mutation(api.supervision.setShareLocation, { supervisionId, share: on });
const send = (who: Person, supervisionId: Id<"supervisions">) =>
  who.mutation(api.supervision.recordLocation, { supervisionId, ...SPOT });
const countLocations = (t: T) =>
  t.run(async (ctx) => (await ctx.db.query("supervisionLocations").collect()).length);

describe("asking and starting", () => {
  test("a friend says yes, and only the supervised person can start it", async () => {
    const s = await scene();
    const supervisionId = await s.ana.mutation(api.supervision.ask, {
      notionId: s.notionId,
      supervisorId: s.ben.id,
    });
    // Asked, but not yet given the plan.
    expect(await view(s.ben, supervisionId)).toMatchObject({
      state: "asked",
      title: "Dumpling run",
      otherName: "Ana Smith",
      plan: null,
      notionId: null,
    });
    await expect(s.ana.mutation(api.supervision.start, { supervisionId })).rejects.toThrow(/say yes/);
    await expect(
      s.ana.mutation(api.supervision.answer, { supervisionId, yes: true }),
    ).rejects.toThrow();
    await s.ben.mutation(api.supervision.answer, { supervisionId, yes: true });
    expect((await view(s.ben, supervisionId))?.plan).toBeNull();
    for (const who of [s.ben, s.cat, s.dan]) {
      await expect(who.mutation(api.supervision.start, { supervisionId })).rejects.toThrow();
    }

    await s.ana.mutation(api.supervision.start, { supervisionId });
    expect(await view(s.ana, supervisionId)).toMatchObject({ state: "active", shareLocation: false });
    expect(await s.ana.query(api.supervision.followedBy, {})).toMatchObject([
      { name: "Ben", active: true, shareLocation: false },
    ]);
    expect(await notices(s.ben)).toEqual([
      "Ana Smith asks you to follow along on “Dumpling run”.",
      "Ana Smith started supervision of “Dumpling run”. You can follow along now.",
    ]);
    expect(await notices(s.ana)).toEqual([
      "Ben will follow along on “Dumpling run”. Start supervision when you’re ready.",
    ]);
  });

  test("only a friend can be asked, by someone in the plan, one at a time", async () => {
    const s = await scene();
    const ask = (who: Person, supervisor: Person) =>
      who.mutation(api.supervision.ask, { notionId: s.notionId, supervisorId: supervisor.id });
    await expect(ask(s.ana, s.dan)).rejects.toThrow(/only ask a friend/);
    await expect(ask(s.ana, s.ana)).rejects.toThrow(/only ask a friend/);
    await expect(ask(s.ben, s.ana)).rejects.toThrow(/not a member/);
    const first = await ask(s.ana, s.ben);
    await expect(ask(s.ana, s.cat)).rejects.toThrow(/already asked/);
    await s.ana.mutation(api.supervision.stop, { supervisionId: first });
    await ask(s.ana, s.cat);
  });

  test("a no starts nothing, and someone else can be asked", async () => {
    const s = await scene();
    const ask = { notionId: s.notionId, supervisorId: s.ben.id };
    const supervisionId = await s.ana.mutation(api.supervision.ask, ask);
    await s.ben.mutation(api.supervision.answer, { supervisionId, yes: false });
    await expect(s.ana.mutation(api.supervision.start, { supervisionId })).rejects.toThrow();
    expect(await s.ben.query(api.supervision.following, {})).toEqual([]);
    await s.ana.mutation(api.supervision.ask, { ...ask, supervisorId: s.cat.id });
  });

  test("a request nobody answered goes away when the plan is over", async () => {
    const s = await scene();
    await s.ana.mutation(api.supervision.ask, { notionId: s.notionId, supervisorId: s.ben.id });
    expect(await s.ben.query(api.supervision.following, {})).toHaveLength(1);
    await s.ana.mutation(api.notions.close, { notionId: s.notionId });
    expect(await s.ben.query(api.supervision.following, {})).toEqual([]);
    await pass(s.t, HOUR);
    const rows = await s.t.run((ctx) => ctx.db.query("supervisions").collect());
    expect(rows.map((r) => r.state)).toEqual(["ended"]);
    expect(await notices(s.ben)).toHaveLength(1);
  });
});

describe("who may read what", () => {
  test("the supervisor gets the plan and nothing else from the room", async () => {
    const s = await scene();
    const stopId = await s.ana.mutation(api.tripPlanner.addItem, {
      notionId: s.notionId,
      label: "Eat",
      timeLabel: "7 PM",
    });
    const supervisionId = await started(s);
    const seen = await view(s.ben, supervisionId);
    expect(seen?.plan).toEqual({
      placeName: "Chinatown",
      placeAddress: null,
      lat: HERE.lat,
      lng: HERE.lng,
      stops: [{ _id: stopId, label: "Eat", timeLabel: "7 PM", placeName: null, lat: null, lng: null }],
      going: ["Ana", "Cat"],
    });

    const { notionId } = s;
    const paginationOpts = { numItems: 10, cursor: null };
    for (const ask of [
      () => s.ben.query(api.messages.list, { notionId, paginationOpts }),
      () => s.ben.query(api.tripPlanner.list, { notionId }),
      () => s.ben.query(api.checkins.listForNotion, { notionId }),
      () => s.ben.query(api.mapFeatures.listPins, { notionId }),
    ]) {
      await expect(ask()).rejects.toThrow(/not a member/);
    }
  });

  test("a stranger, another member and a visitor with a bad link get nothing", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await share(s.ana, supervisionId);
    await send(s.ana, supervisionId);
    await s.ana.mutation(api.supervision.sendMessage, { supervisionId, body: "hi" });
    for (const who of [s.cat, s.dan]) {
      expect(await view(who, supervisionId)).toBeNull();
      expect(await who.query(api.supervision.location, { supervisionId })).toBeNull();
      expect(await who.query(api.supervision.messages, { supervisionId })).toEqual([]);
      expect(await who.query(api.supervision.mine, { notionId: s.notionId })).toBeNull();
      expect(await who.query(api.supervision.following, {})).toEqual([]);
      expect(await who.query(api.supervision.followedBy, {})).toEqual([]);
      const refused = [
        who.mutation(api.supervision.stop, { supervisionId }),
        who.mutation(api.supervision.sendMessage, { supervisionId, body: "hi" }),
        who.mutation(api.supervision.report, { supervisionId, kind: "home_safe" }),
        send(who, supervisionId),
      ];
      for (const attempt of refused) await expect(attempt).rejects.toThrow(/isn’t yours/);
    }
    expect(await s.dan.query(api.supervision.get, { supervisionId: "nonsense" })).toBeNull();
    await expect(s.t.query(api.supervision.get, { supervisionId })).rejects.toThrow(/Not signed in/);
  });

  test("the supervisor cannot act for the supervised person", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    const dueAt = Date.now() + HOUR;
    for (const attempt of [
      share(s.ben, supervisionId),
      send(s.ben, supervisionId),
      s.ben.mutation(api.supervision.report, { supervisionId, kind: "arrived" }),
      s.ben.mutation(api.supervision.setDue, { supervisionId, kind: "arrived", dueAt }),
    ]) {
      await expect(attempt).rejects.toThrow(/isn’t yours/);
    }
  });

  test("a former supervisor learns only that it is over", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await share(s.ana, supervisionId);
    await send(s.ana, supervisionId);
    await s.ana.mutation(api.supervision.sendMessage, { supervisionId, body: "hi" });
    await s.ana.mutation(api.supervision.report, { supervisionId, kind: "arrived" });
    await s.ana.mutation(api.supervision.stop, { supervisionId });

    expect(await view(s.ben, supervisionId)).toMatchObject({
      state: "ended",
      endReason: "stopped",
      plan: null,
      reports: [],
      shareLocation: false,
      homeSafeUntil: null,
    });
    expect(await s.ben.query(api.supervision.location, { supervisionId })).toBeNull();
    expect(await s.ben.query(api.supervision.messages, { supervisionId })).toEqual([]);
    expect(await s.ben.query(api.supervision.following, {})).toEqual([]);
    await expect(
      s.ben.mutation(api.supervision.sendMessage, { supervisionId, body: "hello?" }),
    ).rejects.toThrow(/isn’t on/);
  });

  test("someone the supervisor blocked is not named", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await s.cat.mutation(api.friends.block, { userId: s.ben.id });
    expect((await view(s.ben, supervisionId))?.plan?.going).toEqual(["Ana", "someone"]);
  });
});

describe("how it ends", () => {
  test("stopping works at once and is announced", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await s.ana.mutation(api.supervision.stop, { supervisionId });
    expect((await notices(s.ben)).at(-1)).toMatch(/^Ana Smith stopped supervision/);
    expect(await s.ana.query(api.supervision.followedBy, {})).toEqual([]);
    // Twice is once.
    const before = (await notices(s.ben)).length;
    await s.ana.mutation(api.supervision.stop, { supervisionId });
    expect(await notices(s.ben)).toHaveLength(before);
    await expect(
      s.ana.mutation(api.supervision.report, { supervisionId, kind: "home_safe" }),
    ).rejects.toThrow(/nobody to report to/);
  });

  test("the supervisor can step back, and the supervised person is told", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await s.ben.mutation(api.supervision.stop, { supervisionId });
    expect((await notices(s.ana)).at(-1)).toBe("Ben is no longer following along on “Dumpling run”.");
    expect((await view(s.ana, supervisionId))?.state).toBe("ended");
  });

  test.each(["remove", "block"] as const)("to %s the friend ends it at once, for good", async (what) => {
    const s = await scene();
    const supervisionId = await started(s);
    await share(s.ana, supervisionId);
    await send(s.ana, supervisionId);
    await s.ben.mutation(api.friends[what], { userId: s.ana.id });

    // Before any scheduled job has run.
    for (const who of [s.ana, s.ben]) {
      expect(await view(who, supervisionId)).toMatchObject({
        state: "ended",
        otherName: null,
        endReason: null,
        plan: null,
        homeSafeUntil: null,
      });
    }
    expect(await s.ben.query(api.supervision.location, { supervisionId })).toBeNull();
    await expect(send(s.ana, supervisionId)).rejects.toThrow(/isn’t on/);

    // Making up again does not switch it back on, even before the job ran.
    if (what === "block") await s.ben.mutation(api.friends.unblock, { userId: s.ana.id });
    await befriend(s.t, s.ana, s.ben);
    expect((await view(s.ben, supervisionId))?.state).toBe("ended");

    await pass(s.t, MINUTE);
    // The same words for both, and for removing and blocking.
    for (const who of [s.ana, s.ben]) {
      expect((await notices(who)).at(-1)).toBe("Supervision of “Dumpling run” has ended.");
    }
  });

  test("leaving the plan ends it and hides the plan, but not “home safe”", async () => {
    const s = await scene();
    const supervisionId = await started(s, s.cat, s.ana);
    await share(s.cat, supervisionId);
    await s.cat.mutation(api.notions.leave, { notionId: s.notionId });
    await expect(send(s.cat, supervisionId)).rejects.toThrow(/isn’t on/);
    await pass(s.t, MINUTE);
    expect(await view(s.ana, supervisionId)).toMatchObject({
      state: "ended",
      endReason: "left",
      plan: null,
    });
    await s.cat.mutation(api.supervision.report, { supervisionId, kind: "home_safe" });
    expect((await notices(s.ana)).at(-1)).toBe("Cat Jones is home safe (“Dumpling run”).");
  });

  test("closing the plan ends it: only “home safe” is left, for 12 hours", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await share(s.ana, supervisionId);
    await send(s.ana, supervisionId);
    await s.ana.mutation(api.notions.close, { notionId: s.notionId });

    expect(await view(s.ben, supervisionId)).toMatchObject({ state: "ended", shareLocation: false });
    expect(await s.ben.query(api.supervision.location, { supervisionId })).toBeNull();
    await expect(send(s.ana, supervisionId)).rejects.toThrow(/isn’t on/);
    await pass(s.t, MINUTE);
    expect((await notices(s.ben)).at(-1)).toMatch(/is over, so supervision of Ana Smith has ended/);
    expect((await notices(s.ana)).at(-1)).toMatch(/Tell Ben when you’re home safe/);

    const report = (kind: "arrived" | "home_safe") =>
      s.ana.mutation(api.supervision.report, { supervisionId, kind });
    await expect(report("arrived")).rejects.toThrow(/nobody to report to/);
    await expect(
      s.ana.mutation(api.supervision.sendMessage, { supervisionId, body: "hi" }),
    ).rejects.toThrow(/isn’t on/);
    expect(await s.ana.query(api.supervision.followedBy, {})).toMatchObject([{ active: false }]);

    vi.advanceTimersByTime(HOME_SAFE_WINDOW_MS - 2 * MINUTE);
    await report("home_safe");
    await report("home_safe");
    expect((await notices(s.ben)).filter((n) => n.includes("home safe (“"))).toHaveLength(1);
    expect(await s.ana.query(api.supervision.followedBy, {})).toEqual([]);

    vi.advanceTimersByTime(5 * MINUTE);
    expect(await view(s.ben, supervisionId)).toMatchObject({ plan: null, reports: [] });
    await expect(report("home_safe")).rejects.toThrow(/nobody to report to/);
  });

  test("it ends at the plan’s end time, and does not come back if that moves", async () => {
    const s = await scene();
    await setPlan(s, { endsAt: Date.now() + 90_000 });
    const supervisionId = await started(s);
    await pass(s.t, 90_000, 30_000);
    expect((await notices(s.ben)).at(-1)).toMatch(/is over/);
    await s.ana.mutation(api.notions.updateLobby, {
      notionId: s.notionId,
      endsAt: Date.now() + HOUR,
    });
    expect((await view(s.ben, supervisionId))?.state).toBe("ended");
  });

  test("a plan with no end time is supervised for a day at most", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    vi.setSystemTime(Date.now() + NO_END_TIME_MS - MINUTE);
    expect((await view(s.ana, supervisionId))?.state).toBe("active");
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    expect((await view(s.ana, supervisionId))?.state).toBe("ended");
  });
});

describe("location", () => {
  test("is off until turned on, and hidden when turned off", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    const seen = () => s.ben.query(api.supervision.location, { supervisionId });
    await expect(send(s.ana, supervisionId)).rejects.toThrow(/aren’t sharing/);
    expect(await seen()).toBeNull();

    await share(s.ana, supervisionId);
    await send(s.ana, supervisionId);
    expect(await seen()).toMatchObject({ ...SPOT, accuracyMeters: null });
    // The time does not move on by itself, so an old position shows its age.
    const sentAt = (await seen())!.recordedAt;
    expect(Math.abs(sentAt - Date.now())).toBeLessThan(1000);
    vi.setSystemTime(sentAt + 10 * MINUTE);
    expect((await seen())?.recordedAt).toBe(sentAt);

    await share(s.ana, supervisionId, false);
    expect(await seen()).toBeNull();
    await expect(send(s.ana, supervisionId)).rejects.toThrow(/aren’t sharing/);
    expect(await countLocations(s.t)).toBe(1);
  });

  test("is refused before supervision starts and before the plan does", async () => {
    const s = await scene();
    await setPlan(s, { startsAt: Date.now() + HOUR });
    const supervisionId = await s.ana.mutation(api.supervision.ask, {
      notionId: s.notionId,
      supervisorId: s.ben.id,
    });
    await s.ben.mutation(api.supervision.answer, { supervisionId, yes: true });
    await expect(share(s.ana, supervisionId)).rejects.toThrow(/isn’t on/);
    await expect(send(s.ana, supervisionId)).rejects.toThrow(/isn’t on/);

    await s.ana.mutation(api.supervision.start, { supervisionId });
    await share(s.ana, supervisionId);
    await expect(send(s.ana, supervisionId)).rejects.toThrow(/once the plan has started/);
    vi.setSystemTime(Date.now() + HOUR);
    await send(s.ana, supervisionId);
    expect(await countLocations(s.t)).toBe(1);
  });

  test("bad positions are refused and close-together ones are dropped", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await share(s.ana, supervisionId);
    for (const bad of [{ lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: NaN, lng: 0 }]) {
      await expect(
        s.ana.mutation(api.supervision.recordLocation, { supervisionId, ...bad }),
      ).rejects.toThrow(/place on Earth/);
    }
    await send(s.ana, supervisionId);
    await send(s.ana, supervisionId);
    expect(await countLocations(s.t)).toBe(1);
    vi.setSystemTime(Date.now() + 15_000);
    await send(s.ana, supervisionId);
    expect(await countLocations(s.t)).toBe(2);
  });

  test("positions older than 60 days are deleted, in batches", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await s.ana.mutation(api.supervision.stop, { supervisionId });
    const now = Date.now();
    await s.t.run(async (ctx) => {
      const add = (recordedAt: number) =>
        ctx.db.insert("supervisionLocations", { supervisionId, ...SPOT, recordedAt });
      for (let i = 1; i <= 750; i++) await add(now - LOCATION_KEPT_MS - i);
      await add(now - LOCATION_KEPT_MS + MINUTE);
      await add(now);
    });
    await s.t.mutation(internal.supervision.deleteOldLocations, {});
    expect(await countLocations(s.t)).toBe(252);
    vi.advanceTimersByTime(1000);
    await s.t.finishInProgressScheduledFunctions();
    expect(await countLocations(s.t)).toBe(2);
  });
});

describe("reports", () => {
  const lateNotice = /hasn’t reported/;

  test("each one is passed on", async () => {
    const s = await scene();
    const tripItemId = await s.ana.mutation(api.tripPlanner.addItem, {
      notionId: s.notionId,
      label: "Cinema",
      timeLabel: "8 PM",
    });
    const supervisionId = await started(s);
    const report = (kind: "arrived" | "moving_on" | "heading_home" | "home_safe", stop?: typeof tripItemId) =>
      s.ana.mutation(api.supervision.report, { supervisionId, kind, tripItemId: stop });
    await report("arrived");
    await report("moving_on");
    await report("arrived", tripItemId);
    await report("heading_home");
    await report("home_safe");
    expect((await notices(s.ben)).slice(-5)).toEqual([
      "Ana Smith has arrived at Chinatown (“Dumpling run”).",
      "Ana Smith is moving on from Chinatown (“Dumpling run”).",
      "Ana Smith has arrived at Cinema (“Dumpling run”).",
      "Ana Smith is heading home (“Dumpling run”).",
      "Ana Smith is home safe (“Dumpling run”).",
    ]);
    expect((await view(s.ben, supervisionId))?.reports.map((r) => r.stopName)).toEqual([
      null, null, "Cinema", null, null,
    ]);
  });

  test("a stop from another plan is refused", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    const other = await makeNotion(s.ana);
    const tripItemId = await s.ana.mutation(api.tripPlanner.addItem, {
      notionId: other, label: "Elsewhere", timeLabel: "",
    });
    await expect(
      s.ana.mutation(api.supervision.report, { supervisionId, kind: "arrived", tripItemId }),
    ).rejects.toThrow(/isn’t in the plan/);
  });

  test("a late one alerts the supervisor once, without any location, and reporting clears it", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await s.ana.mutation(api.supervision.setDue, {
      supervisionId, kind: "arrived", dueAt: Date.now() + 5 * MINUTE,
    });
    await pass(s.t, 4 * MINUTE);
    expect((await notices(s.ben)).some((n) => lateNotice.test(n))).toBe(false);
    await pass(s.t, 10 * MINUTE);
    expect((await notices(s.ben)).filter((n) => lateNotice.test(n))).toEqual([
      "⚠️ Ana Smith hasn’t reported “arrived” on time (“Dumpling run”). Check that they’re OK.",
    ]);
    expect((await notices(s.ana)).at(-1)).toMatch(/is late, and Ben has been told/);
    expect(await s.ben.query(api.supervision.following, {})).toMatchObject([{ late: true }]);

    await s.ana.mutation(api.supervision.report, { supervisionId, kind: "arrived" });
    expect(await s.ben.query(api.supervision.following, {})).toMatchObject([{ late: false }]);
    expect((await view(s.ben, supervisionId))?.reports).toMatchObject([{ state: "made", late: false }]);
  });

  test("any report made afterwards clears lateness, even a different one", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await s.ana.mutation(api.supervision.setDue, {
      supervisionId, kind: "arrived", dueAt: Date.now() + MINUTE,
    });
    await pass(s.t, 2 * MINUTE);
    await s.ana.mutation(api.supervision.report, { supervisionId, kind: "moving_on" });
    expect((await view(s.ben, supervisionId))?.reports).toMatchObject([
      { kind: "arrived", state: "late", late: false },
      { kind: "moving_on", state: "made" },
    ]);
  });

  test("reporting in time, moving the time or taking it back means no alert", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    const due = (kind: "arrived" | "moving_on" | "heading_home", minutes: number) =>
      s.ana.mutation(api.supervision.setDue, {
        supervisionId, kind, dueAt: Date.now() + minutes * MINUTE,
      });
    await due("moving_on", 3);
    await due("arrived", 3);
    await s.ana.mutation(api.supervision.report, { supervisionId, kind: "arrived" });
    await due("heading_home", 3);
    await due("heading_home", 20);
    const { reports } = (await view(s.ana, supervisionId))!;
    const movingOn = reports.find((r) => r.kind === "moving_on")!;
    await expect(
      s.ben.mutation(api.supervision.clearDue, { reportId: movingOn._id }),
    ).rejects.toThrow(/isn’t yours/);
    await s.ana.mutation(api.supervision.clearDue, { reportId: movingOn._id });
    await pass(s.t, 10 * MINUTE);
    expect((await notices(s.ben)).some((n) => lateNotice.test(n))).toBe(false);
    await pass(s.t, 11 * MINUTE);
    expect((await notices(s.ben)).filter((n) => lateNotice.test(n))).toHaveLength(1);
  });

  test("heading home drops the stops that were skipped", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    await s.ana.mutation(api.supervision.setDue, {
      supervisionId, kind: "arrived", dueAt: Date.now() + 5 * MINUTE,
    });
    await s.ana.mutation(api.supervision.report, { supervisionId, kind: "heading_home" });
    await pass(s.t, 6 * MINUTE);
    expect((await notices(s.ben)).some((n) => lateNotice.test(n))).toBe(false);
  });

  test("“home safe” still counts as late after the plan is over", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    const set = (kind: "arrived" | "home_safe", minutes: number) =>
      s.ana.mutation(api.supervision.setDue, {
        supervisionId, kind, dueAt: Date.now() + minutes * MINUTE,
      });
    await set("home_safe", 30);
    await set("arrived", 30);
    await s.ana.mutation(api.notions.close, { notionId: s.notionId });
    await pass(s.t, 31 * MINUTE);
    const late = (await notices(s.ben)).filter((n) => lateNotice.test(n));
    expect(late).toHaveLength(1);
    expect(late[0]).toMatch(/home safe/);
    await s.ana.mutation(api.supervision.report, { supervisionId, kind: "home_safe" });
    expect(await s.ben.query(api.supervision.following, {})).toMatchObject([
      { late: false, homeSafe: true },
    ]);
  });

  test("after stopping, or a block, nothing is late", async () => {
    for (const how of ["stop", "block"] as const) {
      const s = await scene();
      const supervisionId = await started(s);
      await s.ana.mutation(api.supervision.setDue, {
        supervisionId, kind: "home_safe", dueAt: Date.now() + 5 * MINUTE,
      });
      if (how === "stop") await s.ana.mutation(api.supervision.stop, { supervisionId });
      else await s.ana.mutation(api.friends.block, { userId: s.ben.id });
      await pass(s.t, 6 * MINUTE);
      expect((await notices(s.ben)).some((n) => lateNotice.test(n))).toBe(false);
    }
  });

  test("due times must be ahead, and before supervision ends", async () => {
    const s = await scene();
    await setPlan(s, { endsAt: Date.now() + HOUR });
    const supervisionId = await started(s);
    const set = (kind: "arrived" | "home_safe", dueAt: number) =>
      s.ana.mutation(api.supervision.setDue, { supervisionId, kind, dueAt });
    await expect(set("arrived", Date.now())).rejects.toThrow(/hasn’t passed/);
    await expect(set("arrived", NaN)).rejects.toThrow(/hasn’t passed/);
    await expect(set("arrived", Date.now() + 2 * HOUR)).rejects.toThrow(/ends before then/);
    await set("home_safe", Date.now() + 2 * HOUR);
  });
});

describe("chat", () => {
  test("goes both ways, with one unread notice however many messages", async () => {
    const s = await scene();
    const supervisionId = await started(s);
    const say = (who: Person, body: string) =>
      who.mutation(api.supervision.sendMessage, { supervisionId, body });
    await say(s.ben, "All good?");
    await say(s.ben, "Ana?");
    await say(s.ana, "  Yes!  ");
    await say(s.ana, "   ");
    await expect(say(s.ana, "x".repeat(1001))).rejects.toThrow(/under 1000/);
    expect(await s.ana.query(api.supervision.messages, { supervisionId })).toMatchObject([
      { body: "All good?", mine: false },
      { body: "Ana?", mine: false },
      { body: "Yes!", mine: true },
    ]);
    expect((await notices(s.ana)).filter((n) => /sent you a message/.test(n))).toHaveLength(1);
    await s.ana.mutation(api.notifications.markAllRead, {});
    await say(s.ben, "Great");
    expect((await notices(s.ana)).filter((n) => /sent you a message/.test(n))).toHaveLength(2);
  });
});
