import { afterEach, expect, test, vi } from "vitest";
import { askAi, hasAi, robotCallsAllowed } from "./ai";

// The network is a fake here: no real AI is called.
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const NO_KEYS = { GMI_API_KEY: "", GROQ_API_KEY: "", PRETEND_AI_URL: "", SITE_URL: "" };
function setUp(env: Partial<typeof NO_KEYS>) {
  for (const [name, value] of Object.entries({ ...NO_KEYS, ...env })) vi.stubEnv(name, value);
}

/** Each reply is given once, in turn, and the last one from then on. */
function aiReplies(...replies: { body: unknown; status?: number; headers?: HeadersInit }[]) {
  let next = 0;
  const fake = vi.fn<typeof fetch>(async () => {
    const { body, status = 200, headers } = replies[Math.min(next++, replies.length - 1)];
    return Response.json(body, { status, headers });
  });
  vi.stubGlobal("fetch", fake);
  return fake;
}
const says = (content: string) => ({ body: { choices: [{ message: { content } }] } });
const sentTo = (fake: ReturnType<typeof aiReplies>) => {
  const [url, init] = fake.mock.calls[0];
  return { url: String(url), body: JSON.parse(init!.body as string) };
};

const messages = [
  { role: "system" as const, content: "the rules" },
  { role: "user" as const, content: "typed by people" },
];
const question = { messages, room: 500, temperature: 0.5 };
const TEST_SITE = "http://localhost:3000";

test("without a key there is no AI", async () => {
  setUp({});
  expect(hasAi()).toBe(false);
  expect(robotCallsAllowed()).toEqual({ perHour: 0, perDay: 0 });
  await expect(askAi(question)).rejects.toThrow("No AI is set up");
});

test("what people typed is sent apart from the rules", async () => {
  setUp({ GMI_API_KEY: "not-a-real-key" });
  const fake = aiReplies(says('{"plans":[]}'));
  expect(await askAi(question)).toBe('{"plans":[]}');
  expect(sentTo(fake).body).toMatchObject({ messages, max_tokens: 500 });
});

test("hyphens and spaces come out as the ones on a keyboard", async () => {
  setUp({ GMI_API_KEY: "not-a-real-key" });
  aiReplies(says('{"title":"Beginner\u2011friendly at 7\u202fPM"}'));
  expect(await askAi(question)).toBe('{"title":"Beginner-friendly at 7 PM"}');
});

test("an error or an empty answer throws, without repeating what was sent", async () => {
  setUp({ GMI_API_KEY: "not-a-real-key" });
  aiReplies({ body: { error: { message: "typed by people", code: "typed by people" } }, status: 500 });
  await expect(askAi(question)).rejects.toThrow(/^The AI answered with error 500$/);
  aiReplies({ body: { choices: [] } });
  await expect(askAi(question)).rejects.toThrow("The AI answered with nothing");
});

const ALL = { GMI_API_KEY: "gmi", GROQ_API_KEY: "groq", PRETEND_AI_URL: "http://127.0.0.1:3999" };

test("on a test deployment the pretend AI comes first, then Groq, then GMI", async () => {
  const usedWith = async (env: Partial<typeof NO_KEYS>) => {
    setUp({ SITE_URL: TEST_SITE, ...env });
    const fake = aiReplies(says("{}"));
    await askAi(question);
    return new URL(sentTo(fake).url).hostname;
  };
  expect(await usedWith(ALL)).toBe("127.0.0.1");
  expect(await usedWith({ ...ALL, PRETEND_AI_URL: "" })).toBe("api.groq.com");
  expect(await usedWith({ GMI_API_KEY: "gmi" })).toBe("api.gmi-serving.com");
});

test.each(["https://rally.example", "https://localhost.rally.example", ""])(
  "a real site (%s) never uses a test-only AI, whatever keys it has",
  async (SITE_URL) => {
    setUp({ ...ALL, SITE_URL });
    const fake = aiReplies(says("{}"));
    await askAi(question);
    expect(sentTo(fake).url).toMatch(/^https:\/\/api\.gmi-serving\.com\//);
    setUp({ ...ALL, SITE_URL, GMI_API_KEY: "" });
    expect(hasAi()).toBe(false);
  },
);

test("the pretend AI can only be on this computer", () => {
  setUp({ SITE_URL: TEST_SITE, PRETEND_AI_URL: "https://elsewhere.example" });
  expect(hasAi()).toBe(false);
});

test("Groq gets room to think, and the robots leave some of its small allowance", async () => {
  setUp({ SITE_URL: TEST_SITE, GROQ_API_KEY: "groq" });
  const fake = aiReplies(says("{}"));
  await askAi(question);
  const { body } = sentTo(fake);
  expect(body.max_completion_tokens).toBeGreaterThan(question.room);
  expect(body).toMatchObject({ include_reasoning: false, response_format: { type: "json_object" } });
  expect(body).not.toHaveProperty("max_tokens");
  expect(robotCallsAllowed().perDay).toBeLessThan(100);
});

test("a busy AI is asked once more if the wait is short, and only once", async () => {
  vi.useFakeTimers();
  setUp({ GMI_API_KEY: "not-a-real-key" });
  const busy = (seconds: string) => ({ body: {}, status: 429, headers: { "retry-after": seconds } });
  const patient = aiReplies(busy("3"), says("{}"));
  const answer = askAi(question);
  await vi.advanceTimersByTimeAsync(2_900);
  expect(patient).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(200);
  expect(await answer).toBe("{}");

  const stillBusy = aiReplies(busy("1"));
  const refused = expect(askAi(question)).rejects.toThrow("error 429");
  await vi.advanceTimersByTimeAsync(5_000);
  await refused;
  expect(stillBusy).toHaveBeenCalledTimes(2);

  const longWait = aiReplies(busy("60"));
  await expect(askAi(question)).rejects.toThrow("error 429");
  expect(longWait).toHaveBeenCalledTimes(1);
});

test("an answer Groq refused for not being JSON is asked for again", async () => {
  setUp({ SITE_URL: TEST_SITE, GROQ_API_KEY: "groq" });
  aiReplies({ body: { error: { code: "json_validate_failed" } }, status: 400 }, says("{}"));
  expect(await askAi(question)).toBe("{}");
});
