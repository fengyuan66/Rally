import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { notify } from "./notifications";
import { befriend, person, Person, setup, T } from "./test.setup";

const { sendNotification, FakePushError } = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  FakePushError: class extends Error {
    constructor(public statusCode: number) {
      super("refused");
    }
  },
}));
vi.mock("web-push", () => ({ sendNotification, WebPushError: FakePushError }));

const MINUTE = 60_000;
const device = (n: number | string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
  p256dh: `p-${n}`,
  auth: `a-${n}`,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("VAPID_PUBLIC_KEY", "public");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private");
  vi.stubEnv("VAPID_SUBJECT", "mailto:test@example.com");
  sendNotification.mockReset().mockResolvedValue({ statusCode: 201 });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function pass(t: T, ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await t.finishInProgressScheduledFunctions();
}
/** Mutation, then action, then its result: each is scheduled by the one before. */
async function settle(t: T) {
  for (let i = 0; i < 4; i++) await pass(t, 1);
}
const tell = (t: T, to: Person, from?: Person, extra: { lockScreen?: string; alertForMs?: number } = {}) =>
  t.run((ctx) =>
    notify(ctx as never, {
      userId: to.id,
      kind: "plan",
      text: "SECRET plan at Ana’s house",
      link: "/notion/x",
      fromUserId: from?.id,
      ...extra,
    }),
  );
const lastNotice = (t: T) => t.run((ctx) => ctx.db.query("notifications").order("desc").first());
const devices = (t: T) => t.run((ctx) => ctx.db.query("pushSubscriptions").collect());

async function world() {
  const t = setup();
  const [ana, ben] = [await person(t, "Ana"), await person(t, "Ben")];
  await befriend(t, ana, ben);
  await ben.mutation(api.push.subscribe, device("ben"));
  return { t, ana, ben };
}

describe("alerts behind notify()", () => {
  test("a notice alerts every device, and the lock screen gives nothing away", async () => {
    const { t, ana, ben } = await world();
    await ben.mutation(api.push.subscribe, device("ben-laptop"));
    await tell(t, ben, ana);
    await settle(t);
    expect(sendNotification).toHaveBeenCalledTimes(2);
    const [target, payload] = sendNotification.mock.calls[0];
    expect(target).toEqual({
      endpoint: device("ben").endpoint,
      keys: { p256dh: "p-ben", auth: "a-ben" },
    });
    expect(JSON.parse(payload)).toMatchObject({
      body: "There is news about one of your plans.",
      link: "/notion/x",
    });
    expect(payload).not.toMatch(/SECRET|Ana/);
    expect((await lastNotice(t))?.alertState).toBe("sent");

    // Once each. The follow-up finds nothing left to do.
    await pass(t, 60 * MINUTE);
    expect(sendNotification).toHaveBeenCalledTimes(2);
  });

  test("without keys, the inbox still works and the app says alerts are off", async () => {
    const { t, ana, ben } = await world();
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    await tell(t, ben, ana);
    await settle(t);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(await ben.query(api.notifications.list, {})).toHaveLength(1);
    expect(await ben.query(api.push.status, {})).toMatchObject({ publicKey: null, health: "server_off" });
    await expect(ben.mutation(api.push.subscribe, device("new"))).rejects.toThrow(/Alerts are off/);
  });

  test("a failed alert is tried again, only on the device that missed it, then given up", async () => {
    const { t, ana, ben } = await world();
    await ben.mutation(api.push.subscribe, device("broken"));
    sendNotification.mockImplementation(async ({ endpoint }) => {
      if (endpoint.endsWith("broken")) throw new FakePushError(500);
      return { statusCode: 201 };
    });
    await tell(t, ben, ana);
    await settle(t);
    await pass(t, 21_000);
    await settle(t);
    const tries = (name: string) =>
      sendNotification.mock.calls.filter(([to]) => to.endpoint.endsWith(name)).length;
    expect([tries("send/ben"), tries("broken")]).toEqual([1, 2]);
    for (let i = 0; i < 40; i++) await pass(t, MINUTE);
    expect([tries("send/ben"), tries("broken")]).toEqual([1, 4]);
    expect(await devices(t)).toHaveLength(2);
  });

  test("an alert that got lost halfway is picked up again", async () => {
    const { t, ana, ben } = await world();
    sendNotification.mockImplementationOnce(() => new Promise(() => {}));
    await tell(t, ben, ana);
    await vi.advanceTimersByTimeAsync(5);
    expect((await lastNotice(t))?.alertState).toBe("waiting");
    await vi.advanceTimersByTimeAsync(20_010);
    await vi.advanceTimersByTimeAsync(5);
    expect(sendNotification).toHaveBeenCalledTimes(2);
    expect((await lastNotice(t))?.alertState).toBe("sent");
  });

  test("a device that threw its subscription away is forgotten", async () => {
    const { t, ana, ben } = await world();
    sendNotification.mockRejectedValue(new FakePushError(410));
    await tell(t, ben, ana);
    await settle(t);
    expect(await devices(t)).toEqual([]);
    expect((await lastNotice(t))?.alertState).toBe("failed");
    expect(await ben.query(api.push.status, {})).toMatchObject({ deviceCount: 0, health: "none" });
  });

  test("an alert that is no use any more is not sent late", async () => {
    const { t, ana, ben } = await world();
    sendNotification.mockRejectedValue(new FakePushError(503));
    await tell(t, ben, ana, { alertForMs: MINUTE });
    await settle(t);
    for (let i = 0; i < 10; i++) await pass(t, MINUTE);
    expect(sendNotification).toHaveBeenCalledTimes(2);
    expect((await lastNotice(t))?.alertState).toBe("failed");
  });
});

describe("alerts stop at a block", () => {
  test("a notice across a block is never written, so never sent", async () => {
    const { t, ana, ben } = await world();
    await ben.mutation(api.friends.block, { userId: ana.id });
    expect(await tell(t, ben, ana)).toBeNull();
    await settle(t);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test("a block that comes before the alert has left still stops it", async () => {
    const { t, ana, ben } = await world();
    await tell(t, ben, ana);
    await ben.mutation(api.friends.block, { userId: ana.id });
    await settle(t);
    await pass(t, 60 * MINUTE);
    expect(sendNotification).not.toHaveBeenCalled();
    expect((await lastNotice(t))?.alertState).toBe("off");
  });
});

describe("a device is private, and belongs to one person", () => {
  test("nothing sent to a client holds a subscription", async () => {
    const { t, ana, ben } = await world();
    await tell(t, ben, ana);
    const seen = JSON.stringify([
      await ben.query(api.push.status, {}),
      await ben.query(api.notifications.list, {}),
      await ana.query(api.push.status, {}),
    ]);
    expect(seen).not.toMatch(/fcm|p-ben|a-ben|private/);
    // Someone else's address cannot be looked up or removed.
    expect(await ana.query(api.push.isOn, { endpoint: device("ben").endpoint })).toBe(false);
    await ana.mutation(api.push.unsubscribe, { endpoint: device("ben").endpoint });
    expect(await devices(t)).toHaveLength(1);
  });

  test("a shared browser goes to whoever turned it on last", async () => {
    const { t, ana, ben } = await world();
    await ana.mutation(api.push.subscribe, device("ben"));
    const rows = await devices(t);
    expect(rows.map((r) => r.userId)).toEqual([ana.id]);
    await tell(t, ben);
    await settle(t);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test.each([
    "http://fcm.googleapis.com/x",
    "https://fcm.googleapis.com.evil.example/x",
    "https://127.0.0.1/x",
    "https://evil.example/fcm.googleapis.com",
    "https://fcm.googleapis.com:8443/x",
    "nonsense",
  ])("Rally will not send to %s", async (endpoint) => {
    const { ana } = await world();
    await expect(
      ana.mutation(api.push.subscribe, { ...device("x"), endpoint }),
    ).rejects.toThrow(/can’t send alerts/);
  });
});

describe("alerts and safehand", () => {
  async function withSafehand(level: "alert" | "distress") {
    const { t, ana, ben } = await world();
    const safehandId = await ana.mutation(api.safehand.create, {
      contactId: ben.id,
      trigger: "button",
      level,
      sendLocation: false,
      sendPlan: false,
      message: "PRIVATE",
    });
    await ben.mutation(api.safehand.answer, { safehandId, agree: true });
    await ana.mutation(api.push.subscribe, device("ana"));
    await ana.mutation(api.safehand.arm, {
      safehandId,
      dueAt: Date.now() + 10 * MINUTE,
      acceptNoAlerts: false,
    });
    await settle(t);
    sendNotification.mockClear();
    return { t, ana, ben, safehandId };
  }
  const bodies = (name: string) =>
    sendNotification.mock.calls
      .filter(([to]) => to.endpoint.endsWith(name))
      .map(([, payload]) => JSON.parse(payload).body);

  test.each([
    ["distress", "Ana may need help. Open Rally now."],
    ["alert", "A friend’s safehand went off. Open Rally to check on them."],
  ] as const)("a %s reaches the lock screen with no more than it should say", async (level, body) => {
    const { t, ana } = await withSafehand(level);
    await pass(t, 10 * MINUTE + 1000);
    await settle(t);
    expect(bodies("ana")).toEqual(["Are you okay? Open Rally to answer."]);
    await pass(t, 5 * MINUTE + 1000);
    await settle(t);
    expect(bodies("ben")).toEqual([body]);
    expect(JSON.stringify(sendNotification.mock.calls.map(([, p]) => p))).not.toMatch(/PRIVATE/);
    const [{ _id: incidentId }] = await ana.query(api.safehand.log, {});
    expect((await ana.query(api.safehand.incident, { incidentId }))?.alert).toBe("sent");
  });

  test("the alarm keeps trying even if an open inbox reads it, until they say they are fine", async () => {
    const { t, ana, ben, safehandId } = await withSafehand("distress");
    sendNotification.mockImplementation(async ({ endpoint }) => {
      if (endpoint.endsWith("ben")) throw new FakePushError(500);
      return { statusCode: 201 };
    });
    await pass(t, 10 * MINUTE + 1000);
    await settle(t);
    await pass(t, 5 * MINUTE + 1000);
    await settle(t);
    expect(bodies("ben")).toHaveLength(1);
    await ben.mutation(api.notifications.markAllRead, {});
    await pass(t, 21_000);
    await settle(t);
    expect(bodies("ben")).toHaveLength(2);

    await ana.mutation(api.safehand.imSafe, { safehandId });
    await settle(t);
    sendNotification.mockClear();
    for (let i = 0; i < 40; i++) await pass(t, MINUTE);
    expect(new Set(bodies("ben"))).toEqual(new Set(["Ana says they’re fine."]));
  });

  test("if the contact loses their last alerts while it is on, the person is told", async () => {
    const { t, ana, ben } = await withSafehand("distress");
    await ben.mutation(api.push.unsubscribe, { endpoint: device("ben").endpoint });
    await settle(t);
    const texts = (await ana.query(api.notifications.list, {})).map((n) => n.text);
    expect(texts.filter((x) => x.includes("Ben no longer has working alerts"))).toHaveLength(1);
    expect((await ana.query(api.safehand.mine, {}))[0].contactAlerts).toBe("none");
  });

  test("a test alert says it is a test, and how it went", async () => {
    const { t, ana, ben, safehandId } = await withSafehand("distress");
    const noticeId = await ana.mutation(api.safehand.testContact, { safehandId });
    expect(await ana.query(api.push.testResult, { noticeId: noticeId! })).toBe("waiting");
    await settle(t);
    expect(bodies("ben")).toEqual([
      "Just a test: nothing is wrong. A friend is checking that alerts reach you.",
    ]);
    expect(await ana.query(api.push.testResult, { noticeId: noticeId! })).toBe("sent");
    expect(await ben.query(api.push.testResult, { noticeId: noticeId! })).toBeNull();
    await expect(ana.mutation(api.safehand.testContact, { safehandId })).rejects.toThrow(/Wait/);
  });
});
