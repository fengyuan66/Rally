// The one door to the AI for the lobby robots (convex/robots.ts). Tests replace
// this file with a fake, so nothing else may talk to the AI for them.

// deepseek-ai/DeepSeek-R1 (GMI's documented example id) 404s on this
// account's serverless endpoint. gemini-3.5-flash-lite is fast, cheap, and
// available on it.
const MODEL = "google/gemini-3.5-flash-lite";
const GMI_URL = "https://api.gmi-serving.com/v1/chat/completions";
/** A robot that waits longer than this is no use to people waiting too. */
const TIMEOUT_MS = 25_000;

/** Without a key there is no AI, and the robots stay at home. */
export function hasAi(): boolean {
  return Boolean(process.env.GMI_API_KEY);
}

/**
 * Asks the AI and gives back what it wrote, which should be JSON. Never trust it:
 * whoever calls this checks every word. Throws if the AI cannot be reached.
 */
export async function askAi({ rules, data }: { rules: string; data: string }): Promise<string> {
  const apiKey = process.env.GMI_API_KEY;
  if (!apiKey) {
    throw new Error("GMI_API_KEY is not set. Run: npx convex env set GMI_API_KEY sk-...");
  }
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(GMI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: rules },
          { role: "user", content: data },
        ],
        max_tokens: 2_500,
        temperature: 0.7,
        response_format: { type: "json_object" },
      }),
      signal: giveUp.signal,
    });
    // The body of an error can repeat what was sent, so only its number is kept.
    if (!response.ok) throw new Error(`The AI answered with error ${response.status}`);
    const answer = await response.json();
    const content: unknown = answer.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content) throw new Error("The AI answered with nothing");
    return content;
  } finally {
    clearTimeout(timer);
  }
}
