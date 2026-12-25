import { afterEach, expect, test, vi } from "vitest";
import { askAi, hasAi } from "./ai";

// The network is a fake here: no real AI is called.
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function aiReplies(body: unknown, status = 200) {
  vi.stubEnv("GMI_API_KEY", "not-a-real-key");
  const fake = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", fake);
  return fake;
}
const question = { rules: "the rules", data: "typed by people" };

test("without a key there is no AI", async () => {
  vi.stubEnv("GMI_API_KEY", "");
  expect(hasAi()).toBe(false);
  await expect(askAi(question)).rejects.toThrow("GMI_API_KEY");
});

test("what people typed is sent apart from the rules", async () => {
  const fake = aiReplies({ choices: [{ message: { content: '{"plans":[]}' } }] });
  expect(await askAi(question)).toBe('{"plans":[]}');
  expect(JSON.parse(fake.mock.calls[0][1]!.body as string).messages).toEqual([
    { role: "system", content: "the rules" },
    { role: "user", content: "typed by people" },
  ]);
});

test("an error or an empty answer throws, without repeating what was sent", async () => {
  aiReplies({ error: "typed by people" }, 500);
  await expect(askAi(question)).rejects.toThrow(/^The AI answered with error 500$/);
  aiReplies({ choices: [] });
  await expect(askAi(question)).rejects.toThrow("The AI answered with nothing");
});
