/**
 * ============================================================================
 * OUTSIDE-CONNECTION PROVIDER — the swappable seam for social-app links.
 * ============================================================================
 *
 * plan.md §3.3 asks for "outside connections — the app connects to Discord
 * groups and other social apps". This module owns everything a *destination*
 * knows about itself: how to read the target the owner pasted, whether that
 * target is well-formed and safe to store, and how to push a message to it.
 *
 * The rest of the app (convex/connections.ts, the UI) only ever sees a
 * `ConnectionProviderId` and the two operations below. It never parses a
 * Discord URL or calls `fetch` itself. To add a second social app later
 * (Slack, Telegram, a generic webhook, …):
 *
 *   1. Write a new object implementing `OutboundConnectionProvider`.
 *   2. Add its id to `CONNECTION_PROVIDERS` and register it in `PROVIDERS`.
 *   3. Change nothing else. `convex/connections.ts` looks a provider up by id
 *      and drives it through this interface only.
 *
 * A provider that needs a fixed, app-wide secret (an OAuth app token, say)
 * must read it from `process.env` inside `post`, which runs in a Convex
 * *action* — never from client code, and never hard-coded here. The Discord
 * provider below needs no such secret: a Discord webhook URL is itself the
 * credential, and the owner pastes their own. That per-Notion secret lives in
 * the database, gated to the owner (see convex/connections.ts), not in env.
 */

export const CONNECTION_PROVIDERS = ["discord"] as const;
export type ConnectionProviderId = (typeof CONNECTION_PROVIDERS)[number];

/** The owner pasted this raw string; the provider decides what it means. */
export type ValidationResult =
  | { ok: true; endpoint: string; label: string }
  | { ok: false; reason: string };

/** A plain-text post. Kept minimal so every provider can render it. */
export interface OutboundMessage {
  content: string;
}

export interface OutboundConnectionProvider {
  readonly id: ConnectionProviderId;
  /** Shown in the UI, e.g. "Discord". */
  readonly name: string;

  /**
   * Check the pasted target is well-formed and safe to store. Pure — no
   * network — so it may run inside a mutation before the row is written.
   * `endpoint` is the exact secret string to persist; `label` is a short,
   * non-secret description for display.
   */
  validate(rawEndpoint: string): ValidationResult;

  /**
   * A display form of the stored endpoint with the secret part hidden, so the
   * owner can confirm which channel is wired up without the raw token ever
   * being sent back to any client.
   */
  mask(endpoint: string): string;

  /**
   * Push a message to the endpoint. Network I/O — ONLY ever called from a
   * Convex action. Throws on a non-success response; the caller records the
   * error.
   */
  post(endpoint: string, message: OutboundMessage): Promise<void>;
}

// ---------------------------------------------------------------------------
// Discord — outgoing channel webhook.
// ---------------------------------------------------------------------------

/**
 * A Discord webhook URL carries its own bearer token in the path, so the URL
 * *is* the secret. These are the hosts Discord serves webhooks on; the token
 * segment after the id is what must never be shown or logged in full.
 */
const DISCORD_WEBHOOK_PATH = /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/;

function isDiscordHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  // Exact match or a genuine Discord subdomain (canary./ptb.). This rejects
  // look-alikes like "discord.com.evil.example" because that host ends in
  // ".example", not ".discord.com".
  return (
    host === "discord.com" ||
    host === "discordapp.com" ||
    host.endsWith(".discord.com") ||
    host.endsWith(".discordapp.com")
  );
}

export const discordProvider: OutboundConnectionProvider = {
  id: "discord",
  name: "Discord",

  validate(rawEndpoint) {
    const trimmed = rawEndpoint.trim();
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return { ok: false, reason: "That is not a valid URL." };
    }
    if (url.protocol !== "https:") {
      return { ok: false, reason: "A Discord webhook URL must start with https://." };
    }
    if (!isDiscordHost(url.hostname)) {
      return { ok: false, reason: "That host is not a Discord webhook endpoint." };
    }
    if (!DISCORD_WEBHOOK_PATH.test(url.pathname)) {
      return {
        ok: false,
        reason: "That does not look like a Discord channel webhook URL.",
      };
    }
    // Store the origin + path only; a stray ?wait= or #fragment is dropped so
    // the stored secret is exactly the webhook and nothing else.
    const endpoint = `${url.origin}${url.pathname}`;
    const webhookId = url.pathname.split("/").filter(Boolean).at(-2) ?? "webhook";
    return { ok: true, endpoint, label: `Discord webhook #${webhookId}` };
  },

  mask(endpoint) {
    try {
      const url = new URL(endpoint);
      const segments = url.pathname.split("/");
      // Last segment is the token. Keep the id, hide the token.
      if (segments.length > 0) segments[segments.length - 1] = "••••";
      return `${url.origin}${segments.join("/")}`;
    } catch {
      return "Discord webhook";
    }
  },

  async post(endpoint, message) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Discord caps webhook content at 2000 characters.
      body: JSON.stringify({ content: message.content.slice(0, 2000) }),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 200);
      throw new Error(`Discord rejected the post (${response.status})${detail ? `: ${detail}` : ""}`);
    }
  },
};

/** Every provider the app knows, keyed by id. Add new social apps here. */
const PROVIDERS: Record<ConnectionProviderId, OutboundConnectionProvider> = {
  discord: discordProvider,
};

export function getProvider(id: ConnectionProviderId): OutboundConnectionProvider {
  return PROVIDERS[id];
}
