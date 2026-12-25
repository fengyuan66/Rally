import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { askAi } from "./ai";
import { makeNotion, person, setup } from "./test.setup";

// The AI is a fake here, told what to answer.
vi.mock("./ai", () => ({ hasAi: () => true, askAi: vi.fn(), robotCallsAllowed: vi.fn() }));
const aiSays = (answer: unknown) =>
  vi.mocked(askAi).mockResolvedValue(typeof answer === "string" ? answer : JSON.stringify(answer));

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(askAi).mockReset();
});
afterEach(() => vi.restoreAllMocks());

test("its steps go after what is already planned", async () => {
  const t = setup();
  const ana = await person(t, "ana");
  const notionId = await makeNotion(ana);
  await ana.mutation(api.tripPlanner.addItem, { notionId, label: "Meet", timeLabel: "6:00 PM" });
  aiSays({ steps: [{ label: "Eat", timeLabel: "7:00 PM" }, { label: 7 }, { label: "Walk", timeLabel: "" }] });
  await ana.action(api.tripPlanner.generateItinerary, { notionId });
  const steps = await ana.query(api.tripPlanner.list, { notionId });
  expect(steps.map(({ label, timeLabel }) => [label, timeLabel])).toEqual([
    ["Meet", "6:00 PM"],
    ["Eat", "7:00 PM"],
    ["Walk", "Any time"],
  ]);
  const [{ messages }] = vi.mocked(askAi).mock.calls[0];
  expect(JSON.parse(messages[1].content).already_planned).toEqual(["6:00 PM: Meet"]);
});

test.each(["not JSON", { steps: [] }, { hello: 1 }])("a useless answer adds nothing (%j)", async (answer) => {
  const t = setup();
  const ana = await person(t, "ana");
  const notionId = await makeNotion(ana);
  aiSays(answer);
  await expect(ana.action(api.tripPlanner.generateItinerary, { notionId })).rejects.toThrow("isn’t available");
  expect(await ana.query(api.tripPlanner.list, { notionId })).toEqual([]);
});

test("only members may ask, and it uses up the helper's allowance", async () => {
  const t = setup();
  const [ana, ben] = [await person(t, "ana"), await person(t, "ben")];
  const notionId = await makeNotion(ana);
  aiSays({ steps: [{ label: "Eat", timeLabel: "7:00 PM" }] });
  await expect(ben.action(api.tripPlanner.generateItinerary, { notionId })).rejects.toThrow();
  expect(askAi).not.toHaveBeenCalled();
  for (let i = 0; i < 40; i++) await ana.action(api.tripPlanner.generateItinerary, { notionId });
  await expect(ana.action(api.tripPlanner.generateItinerary, { notionId })).rejects.toThrow("asked the helper a lot");
  expect(askAi).toHaveBeenCalledTimes(40);
});
