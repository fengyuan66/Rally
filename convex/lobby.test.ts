import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { haversineMeters, roughArea } from "./geo";
import { handExpiresAt } from "../lib/when";
import {
  befriend,
  bornYearsAgo,
  HERE,
  makeNotion,
  NEARBY,
  person,
  Person,
  raiseHand,
  setup,
  T,
} from "./test.setup";

// Friday 26 June 2026, 7 in the evening in Victoria.
const FRIDAY_EVENING = Date.parse("2026-06-27T02:00:00Z");
const ZONE = "America/Vancouver";
const HOUR = 60 * 60_000;

beforeEach(() => void vi.useFakeTimers({ now: FRIDAY_EVENING }));
afterEach(() => void vi.useRealTimers());

type RaiseArgs = (typeof api.statuses.raise)["_args"];
const HAND: RaiseArgs = {
  openTo: "anyone",
  when: "now",
  timeZone: ZONE,
  mood: "food",
  freeText: "dumplings?",
  ...NEARBY,
};
const raise = (who: Person, options: Partial<RaiseArgs> = {}) =>
  who.mutation(api.statuses.raise, { ...HAND, ...options });

async function passTime(t: T, ms: number) {
  vi.advanceTimersByTime(ms);
  await t.finishInProgressScheduledFunctions();
}

/** The names someone sees in the Lobby, one entry per person or party. */
async function sees(viewer: Person): Promise<string[]> {
  const { groups } = await viewer.query(api.lobby.around, NEARBY);
  return groups.map((group) => group.people.map((p) => p.name).sort().join(" + ")).sort();
}

describe("who a hand is open to", () => {
  // Whether a friend and a stranger see it and may invite its owner.
  test.each([
    ["anyone", { friend: true, stranger: true }],
    ["friends", { friend: true, stranger: false }],
    ["strangers", { friend: false, stranger: true }],
    ["custom", { friend: false, stranger: true }],
  ] as const)("%s", async (openTo, expected) => {
    const t = setup();
    const [ana, friend, stranger, other] = [
      await person(t, "Ana"),
      await person(t, "Friend"),
      await person(t, "Stranger"),
      await person(t, "Other"),
    ];
    await befriend(t, ana, friend);
    await raise(ana, { openTo, openToUserIds: openTo === "custom" ? [stranger.id] : undefined });

    expect(await sees(friend)).toEqual(expected.friend ? ["Ana"] : []);
    expect(await sees(stranger)).toEqual(expected.stranger ? ["Ana"] : []);
    expect(await sees(other)).toEqual(openTo === "anyone" || openTo === "strangers" ? ["Ana"] : []);

    const notionId = await makeNotion(stranger);
    const [{ outcome }] = await stranger.mutation(api.lobby.invite, {
      notionId,
      userIds: [ana.id],
      partyIds: [],
    });
    expect(outcome).toBe(expected.stranger ? "sent" : "not_allowed");
  });

  test("is not told to anyone else, and neither is the list", async () => {
    const t = setup();
    const [ana, viewer] = [await person(t, "Ana"), await person(t, "Viewer")];
    await raise(ana, { openTo: "custom", openToUserIds: [viewer.id] });
    const seen = [
      await viewer.query(api.lobby.around, NEARBY),
      await viewer.query(api.statuses.nearby, NEARBY),
    ];
    expect(JSON.stringify(seen)).not.toMatch(/openTo|custom|expiresAt|radiusMeters/);
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({
      up: true,
      openTo: "custom",
      openToUserIds: [viewer.id],
    });
  });

  test("a list needs someone on it whom you may meet", async () => {
    const t = setup();
    const [ana, blocked] = [await person(t, "Ana"), await person(t, "Blocked")];
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    await blocked.mutation(api.friends.block, { userId: ana.id });
    for (const openToUserIds of [[], [ana.id], [blocked.id, kid.id]]) {
      await expect(raise(ana, { openTo: "custom", openToUserIds })).rejects.toThrow(/at least one/);
    }
  });

  test("someone under 18 meets only friends, whatever they choose", async () => {
    const t = setup();
    const kid = await person(t, "Kid", { birthDate: bornYearsAgo(15) });
    const [friend, stranger] = [await person(t, "Friend"), await person(t, "Stranger")];
    await befriend(t, kid, friend);
    await raise(stranger);
    for (const openTo of ["anyone", "strangers", "friends"] as const) {
      await raise(kid, { openTo });
      expect(await sees(stranger)).toEqual([]);
    }
    expect(await sees(kid)).toEqual([]);
    expect(await sees(friend)).toEqual(["Kid", "Stranger"]);
  });
});

describe("raising, changing and lowering", () => {
  test("changing it keeps one hand, and lowering hides it", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await raise(ana);
    await raise(ana, { mood: "chaotic", when: "weekend", freeText: "  board games  " });
    const { groups } = await ben.query(api.lobby.around, NEARBY);
    expect(groups).toMatchObject([
      { mood: "chaotic", when: "weekend", freeText: "board games", partyId: null },
    ]);
    await ana.mutation(api.statuses.lower, {});
    expect(await sees(ben)).toEqual([]);
    expect(await ana.query(api.statuses.mine, {})).toMatchObject({ up: false, mood: "chaotic" });
  });

  test("it comes down by itself, on the server, when its time is up", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await raise(ana);
    await passTime(t, HOUR);
    await raise(ana); // The first timer must not cut this one short.
    await passTime(t, 1.5 * HOUR);
    expect(await sees(ben)).toEqual(["Ana"]);
    await passTime(t, HOUR);
    expect(await sees(ben)).toEqual([]);
    const active = await t.run(async (ctx) => (await ctx.db.query("statuses").first())!.active);
    expect(active).toBe(false);
  });

  test("nonsense is refused", async () => {
    const t = setup();
    const ana = await person(t, "Ana");
    await expect(raise(ana, { lat: 1000 })).rejects.toThrow(/where you are/);
    await expect(raise(ana, { timeZone: "Mars/Base" })).rejects.toThrow(/time zone/);
    await expect(raise(ana, { mood: "sleepy" })).rejects.toThrow(/mood/);
  });
});

describe("when a hand comes down", () => {
  const at = (when: "now" | "tonight" | "weekend", now: string, zone = ZONE) =>
    new Date(handExpiresAt(when, zone, Date.parse(now))).toISOString();

  test("now lasts two hours", () => {
    expect(at("now", "2026-06-27T02:00:00Z")).toBe("2026-06-27T04:00:00.000Z");
  });

  test("tonight ends at four in the morning, on the person's own clock", () => {
    expect(at("tonight", "2026-06-27T02:00:00Z")).toBe("2026-06-27T11:00:00.000Z");
    // The same moment is already Saturday morning in Tokyo.
    expect(at("tonight", "2026-06-27T02:00:00Z", "Asia/Tokyo")).toBe("2026-06-27T19:00:00.000Z");
    // One in the morning is still tonight. Ten to four means the next night.
    expect(at("tonight", "2026-06-27T08:00:00Z")).toBe("2026-06-27T11:00:00.000Z");
    expect(at("tonight", "2026-06-27T10:50:00Z")).toBe("2026-06-28T11:00:00.000Z");
  });

  test("this weekend ends with Sunday, whatever day it is", () => {
    const monday = "2026-06-29T07:00:00.000Z";
    for (const now of ["2026-06-22T19:00:00Z", "2026-06-27T02:00:00Z", "2026-06-28T19:00:00Z"]) {
      expect(at("weekend", now)).toBe(monday);
    }
    expect(at("weekend", "2026-06-29T06:30:00Z")).toBe("2026-07-06T07:00:00.000Z");
  });

  test("holds across a clock change", () => {
    // Clocks go forward in Victoria at 2 in the morning on 8 March 2026.
    expect(at("tonight", "2026-03-08T05:00:00Z")).toBe("2026-03-08T11:00:00.000Z");
    expect(at("weekend", "2026-03-07T20:00:00Z")).toBe("2026-03-09T07:00:00.000Z");
  });
});

describe("where someone is", () => {
  const EXACT = { lat: 48.42871234, lng: -123.36519876 };

  test("an area is several hundred metres, and always the same one", () => {
    for (const [lat, lng] of [[48.4287, -123.3651], [0, 0], [-33.86, 151.2], [89.9, 179.9]]) {
      const area = roughArea(lat, lng);
      expect(haversineMeters(lat, lng, area.lat, area.lng)).toBeLessThan(400);
      expect(roughArea(area.lat, area.lng)).toEqual(area);
    }
    // Small moves inside an area change nothing, so there is nothing to average.
    const middle = roughArea(EXACT.lat, EXACT.lng);
    for (let i = 0; i < 50; i++) {
      const near = [middle.lat + (i - 25) * 0.00009, middle.lng + (25 - i) * 0.0001] as const;
      expect(roughArea(...near)).toEqual(middle);
    }
  });

  test("never leaves the server, even for a row that still holds it", async () => {
    const t = setup();
    const viewer = await person(t, "Viewer");
    const friend = await person(t, "Friend");
    await befriend(t, viewer, friend);
    // One from before the Lobby, with the exact position stored, and a new one.
    await raiseHand(t, friend, EXACT);
    await raise(await person(t, "New"), EXACT);
    await friend.mutation(api.lobby.visit, EXACT);

    const nearby = await viewer.query(api.statuses.nearby, NEARBY);
    const lobby = await viewer.query(api.lobby.around, NEARBY);
    expect(nearby).toHaveLength(2);
    expect(lobby.groups).toHaveLength(2);
    const area = roughArea(EXACT.lat, EXACT.lng);
    for (const { status } of nearby) expect(status).toMatchObject(area);
    for (const group of lobby.groups) expect(group.area).toEqual(area);
    expect(JSON.stringify([nearby, lobby])).not.toMatch(/48\.42871|123\.36519/);

    // Nothing new is even stored exactly.
    const stored = await t.run(async (ctx) => [
      ...(await ctx.db.query("statuses").collect()).slice(1),
      ...(await ctx.db.query("lobbyVisits").collect()),
    ]);
    for (const row of stored) expect(row).toMatchObject(area);
  });

  test("cannot be found by changing how far you look", async () => {
    const t = setup();
    const viewer = await person(t, "Viewer");
    const area = roughArea(EXACT.lat, EXACT.lng);
    // Two people at opposite sides of one area look exactly alike from anywhere.
    await raiseHand(t, await person(t, "A"), { lat: area.lat + 0.0024, lng: area.lng + 0.003 });
    await raiseHand(t, await person(t, "B"), { lat: area.lat - 0.0024, lng: area.lng - 0.003 });
    for (const [dLat, dLng] of [[0.02, 0], [-0.02, 0], [0, 0.03], [0.001, -0.002]]) {
      for (let radiusMeters = 0; radiusMeters <= 4_000; radiusMeters += 200) {
        const around = { lat: area.lat + dLat, lng: area.lng + dLng, radiusMeters };
        const seen = await viewer.query(api.statuses.nearby, around);
        expect([0, 2]).toContain(seen.length);
      }
    }
  });
});

describe("looking around", () => {
  const visit = (who: Person) => who.mutation(api.lobby.visit, HERE);
  const lookers = async (viewer: Person) =>
    (await viewer.query(api.lobby.around, NEARBY)).lookers;

  test("others see how many are looking, never who", async () => {
    const t = setup();
    const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
    await visit(ben);
    await visit(cat);
    await visit(ana);
    await visit(ben);
    const scene = await ana.query(api.lobby.around, NEARBY);
    expect(scene).toEqual({ groups: [], lookers: 2 });
  });

  test("stops counting on leaving, on raising a hand, and after silence", async () => {
    const t = setup();
    const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
    for (const who of [ben, cat]) await visit(who);
    await raise(ben);
    await visit(ben); // Their open page keeps saying hello.
    expect(await lookers(ana)).toBe(1);
    await cat.mutation(api.lobby.stopLooking, {});
    expect(await lookers(ana)).toBe(0);
    await visit(cat);
    await passTime(t, 3 * 60_000);
    expect(await lookers(ana)).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("lobbyVisits").collect())).toEqual([]);
  });

  test("without a hand up, only a friend can invite you", async () => {
    const t = setup();
    const [ana, friend, stranger] = [
      await person(t, "Ana"),
      await person(t, "Friend"),
      await person(t, "Stranger"),
    ];
    await befriend(t, ana, friend);
    await visit(ana);
    const inviteFrom = async (who: Person) => {
      const notionId = await makeNotion(who);
      const args = { notionId, userIds: [ana.id], partyIds: [] };
      return (await who.mutation(api.lobby.invite, args))[0].outcome;
    };
    expect(await inviteFrom(stranger)).toBe("not_allowed");
    expect(await inviteFrom(friend)).toBe("sent");
    expect(await t.query(internal.access.checkMatch, { userIds: [ana.id, friend.id] })).toBe(false);
  });

  test("you can only invite people to a plan you are in", async () => {
    const t = setup();
    const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
    await raise(ana);
    const notionId = await makeNotion(await person(t, "Owner"));
    const args = { notionId, userIds: [ana.id], partyIds: [] };
    await expect(ben.mutation(api.lobby.invite, args)).rejects.toThrow(/not a member/);
  });
});
