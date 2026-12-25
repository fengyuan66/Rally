// The one door to the AI. The lobby robots (convex/robots.ts), the helper
// (convex/helper.ts) and the trip planner (convex/tripPlanner.ts) all come through
// here, and none of them knows which company answers.
//
//   GMI Cloud   what Rally runs on.
//   Groq        for trying things out. Test deployments only.
//   pretend     scripts/pretend-ai.mjs, a program on your own computer that makes up
//               answers, so tests cost nothing. Test deployments only.
//
// The first one that is set up is used, looking at pretend, then Groq, then GMI.
// Every limit, ours and theirs, is written down in DOCUMENTATION/rate-limits.md.

export type AiMessage = { role: "system" | "user" | "assistant"; content: string };

type Provider = {
  name: "pretend" | "groq" | "gmi";
  url: string;
  key: string;
  model: string;
  /** What this company wants in the request on top of the usual. `room` is for the answer. */
  settings: (room: number) => Record<string, unknown>;
  /** Calls the lobby robots may make, for all of Rally together. */
  robotCalls: { perHour: number; perDay: number };
};

/** How long the AI may take. Whoever is waiting for an answer has given up by then. */
const TIMEOUT_MS = 25_000;
/** A busy AI is asked once more if it says it needs no longer than this. */
const PATIENCE_MS = 10_000;

const ROBOT_CALLS = { perHour: 60, perDay: 500 };

/**
 * Whether this deployment is for testing: the site it belongs to is on someone's own
 * computer. Real people's deployment has a real address, so it can never use a
 * test-only AI, even if a key for one ends up there by mistake.
 */
function isTestDeployment(): boolean {
  return isOnThisComputer(process.env.SITE_URL);
}

function isOnThisComputer(url: string | undefined): boolean {
  try {
    return ["localhost", "127.0.0.1"].includes(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

function provider(): Provider | null {
  const pretend = process.env.PRETEND_AI_URL;
  if (pretend && isTestDeployment() && isOnThisComputer(pretend)) {
    return {
      name: "pretend",
      url: pretend,
      key: "none",
      model: "pretend",
      settings: (room) => ({ max_tokens: room }),
      robotCalls: ROBOT_CALLS,
    };
  }
  if (process.env.GROQ_API_KEY && isTestDeployment()) {
    return {
      name: "groq",
      url: "https://api.groq.com/openai/v1/chat/completions",
      key: process.env.GROQ_API_KEY.trim(),
      model: "openai/gpt-oss-120b",
      settings: (room) => ({
        // This model thinks before it answers, and its thinking comes out of the same room.
        max_completion_tokens: room + 1_000,
        reasoning_effort: "low",
        include_reasoning: false,
      }),
      // The free plan allows 100 a day for everything, so this leaves some for the helper.
      robotCalls: { perHour: 20, perDay: 50 },
    };
  }
  if (process.env.GMI_API_KEY) {
    return {
      name: "gmi",
      url: "https://api.gmi-serving.com/v1/chat/completions",
      key: process.env.GMI_API_KEY.trim(),
      // deepseek-ai/DeepSeek-R1 (GMI's documented example id) 404s on this
      // account's serverless endpoint. gemini-3.5-flash-lite is fast, cheap, and
      // available on it.
      model: "google/gemini-3.5-flash-lite",
      settings: (room) => ({ max_tokens: room }),
      robotCalls: ROBOT_CALLS,
    };
  }
  return null;
}

/** Without a key there is no AI, and the robots stay at home. */
export function hasAi(): boolean {
  return provider() !== null;
}

/** How often the lobby robots may ask, which depends on who answers. */
export function robotCallsAllowed(): { perHour: number; perDay: number } {
  return provider()?.robotCalls ?? { perHour: 0, perDay: 0 };
}

/**
 * Asks the AI and gives back what it wrote, which should be JSON. Never trust it:
 * whoever calls this checks every word. Throws if the AI cannot be reached.
 */
export async function askAi(question: {
  messages: AiMessage[];
  /** The longest answer there is room for, in tokens. */
  room: number;
  temperature: number;
  /** For when nobody is waiting: how long a busy AI may ask us to hold on. */
  patienceMs?: number;
}): Promise<string> {
  const { messages, room, temperature, patienceMs = PATIENCE_MS } = question;
  const ai = provider();
  if (!ai) {
    throw new Error("No AI is set up. Run: npx convex env set GMI_API_KEY");
  }
  const started = Date.now();
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), TIMEOUT_MS + patienceMs);
  try {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(ai.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${ai.key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: ai.model,
          messages,
          temperature,
          response_format: { type: "json_object" },
          ...ai.settings(room),
        }),
        signal: giveUp.signal,
      });
      if (response.ok) {
        const answer = await response.json();
        noteCost(ai.name, answer?.usage, Date.now() - started, response);
        const content: unknown = answer?.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content) throw new Error("The AI answered with nothing");
        return plainTyping(content);
      }
      const code = await errorCode(response);
      const pause = attempt === 1 ? pauseBeforeAskingAgain(response, code, patienceMs) : null;
      if (pause === null) {
        throw new Error(`The AI answered with error ${response.status}${code && ` (${code})`}`);
      }
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Some models write hyphens and spaces that look ordinary and are not, which trips up our checks. */
const plainTyping = (text: string) => text.replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f]/g, " ");

/** One line in the deployment's log for each call, with numbers only and never any words. */
function noteCost(name: string, usage: unknown, ms: number, response: Response) {
  const { prompt_tokens: read = "?", completion_tokens: wrote = "?" } = (usage ?? {}) as Record<string, unknown>;
  const left = response.headers.get("x-ratelimit-remaining-requests");
  console.info(`AI ${name}: read ${read}, wrote ${wrote} tokens in ${ms} ms${left ? `, ${left} calls left today` : ""}`);
}

/** The short name of an error, if there is one. The rest can repeat what was sent, so it is dropped. */
async function errorCode(response: Response): Promise<string> {
  const body = await response.json().catch(() => null);
  const code: unknown = body?.error?.code;
  return typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : "";
}

/** How long to wait before asking once more, or null if that is no use. */
function pauseBeforeAskingAgain(response: Response, code: string, longest: number): number | null {
  // Groq checks that the answer is JSON and refuses it if not. The next one usually is.
  if (code === "json_validate_failed") return 0;
  const seconds = Number(response.headers.get("retry-after") ?? NaN);
  const pause = seconds * 1_000;
  return response.status === 429 && pause <= longest ? pause : null;
}
