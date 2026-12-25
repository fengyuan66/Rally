import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { befriend, makeNotion, person, setup } from "./test.setup";

async function world() {
  const t = setup();
  const [ana, ben, cat] = [await person(t, "Ana"), await person(t, "Ben"), await person(t, "Cat")];
  await befriend(t, ana, ben);
  const notionId = await makeNotion(ana, { title: "Dumpling run", joinPassword: "secret-pass" });
  return { t, ana, ben, cat, notionId };
}
const idOf = (link: string | null) => link?.split("/").pop() ?? "";

test("one tap sends the automatic message, with only the plan's basics", async () => {
  const { t, ana, ben, cat, notionId } = await world();
  await ana.mutation(api.messages.send, { notionId, body: "private chat" });
  await ana.mutation(api.tripPlanner.addItem, { notionId, label: "Secret stop", timeLabel: "9 pm" });
  await ana.mutation(api.letKnow.send, { notionId, toUserId: ben.id });
  await ana.mutation(api.letKnow.send, { notionId, toUserId: ben.id }); // a double tap

  const notices = await ben.query(api.notifications.list, {});
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatchObject({
    kind: "let_know",
    text: "Ana would like to let you know that they plan to go to “Dumpling run”.",
  });
  const letKnowId = idOf(notices[0].link);
  const seen = await ben.query(api.letKnow.get, { letKnowId });
  expect(Object.keys(seen!).sort()).toEqual(["from", "plan", "sentAt", "text"]);
  expect(Object.keys(seen!.plan).sort()).toEqual(["lat", "lng", "placeName", "title"]);
  expect(JSON.stringify(seen)).not.toMatch(/private chat|Secret stop|secret-pass|inviteCode/);

  // It opens nothing else, and it is a copy: later changes stay in the room.
  await expect(ben.query(api.tripPlanner.list, { notionId })).rejects.toThrow(/not a member/);
  await expect(ben.mutation(api.notions.join, { notionId })).rejects.toThrow();
  await t.run((ctx) => ctx.db.patch(notionId, { title: "Changed" }));
  expect((await ben.query(api.letKnow.get, { letKnowId }))?.plan.title).toBe("Dumpling run");

  expect(await cat.query(api.letKnow.get, { letKnowId })).toBeNull();
  expect(await ben.query(api.letKnow.get, { letKnowId: "nonsense" })).toBeNull();
  await ana.mutation(api.friends.block, { userId: ben.id });
  expect(await ben.query(api.letKnow.get, { letKnowId })).toBeNull();
});

test("only a member, only to a friend, only while the plan is on", async () => {
  const { ana, ben, cat, notionId } = await world();
  await expect(ana.mutation(api.letKnow.send, { notionId, toUserId: cat.id })).rejects.toThrow(/friend/);
  await expect(ben.mutation(api.letKnow.send, { notionId, toUserId: ana.id })).rejects.toThrow(/member/);
  await ana.mutation(api.notions.close, { notionId });
  await expect(ana.mutation(api.letKnow.send, { notionId, toUserId: ben.id })).rejects.toThrow(/over/);
});
