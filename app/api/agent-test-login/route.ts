import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const testLoginAction = makeFunctionReference<"action">("auth:signIn");

function configuration() {
  const enabled = process.env.NODE_ENV === "development" && process.env.RALLY_AGENT_LOGIN_ENABLED === "true";
  const email = process.env.RALLY_AGENT_LOGIN_EMAIL?.trim();
  const password = process.env.RALLY_AGENT_LOGIN_PASSWORD;
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

  return {
    enabled: Boolean(enabled && email && password && convexUrl),
    email,
    password,
    convexUrl,
    label: process.env.RALLY_AGENT_LOGIN_NAME?.trim() || "test account",
  };
}

function notFound() {
  return new NextResponse(null, { status: 404 });
}

function hasTokens(value: unknown): value is { tokens: { token: string; refreshToken: string } } {
  if (typeof value !== "object" || value === null || !("tokens" in value)) return false;
  const tokens = value.tokens;
  return (
    typeof tokens === "object" &&
    tokens !== null &&
    "token" in tokens &&
    "refreshToken" in tokens &&
    typeof tokens.token === "string" &&
    typeof tokens.refreshToken === "string"
  );
}

// This is intentionally a complete, development-only seam. It lets local test
// agents authenticate without ever receiving the configured account password.
// Remove this route and AgentTestLogin.tsx to remove the feature wholesale.
export async function GET() {
  const { enabled, label } = configuration();
  if (!enabled) return notFound();

  return NextResponse.json({ label }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST() {
  const { enabled, email, password, convexUrl } = configuration();
  if (!enabled || !email || !password || !convexUrl) return notFound();

  try {
    const client = new ConvexHttpClient(convexUrl, { logger: false });
    const result: unknown = await client.action(testLoginAction, {
      provider: "password",
      params: { flow: "signIn", email, password },
    });

    if (!hasTokens(result)) {
      return NextResponse.json({ error: "Test account sign-in was refused." }, { status: 401 });
    }

    return NextResponse.json(result.tokens, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Test account sign-in failed." }, { status: 401 });
  }
}
