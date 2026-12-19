"use client";

import { useEffect, useState } from "react";

type TestLoginConfiguration = { label: string };
type SessionTokens = { token: string; refreshToken: string };

function isConfiguration(value: unknown): value is TestLoginConfiguration {
  return typeof value === "object" && value !== null && "label" in value && typeof value.label === "string";
}

function hasSessionTokens(value: unknown): value is SessionTokens {
  return (
    typeof value === "object" &&
    value !== null &&
    "token" in value &&
    "refreshToken" in value &&
    typeof value.token === "string" &&
    typeof value.refreshToken === "string"
  );
}

// Companion to app/api/agent-test-login/route.ts. This component only appears
// when that development-only route confirms the server-side account is set up.
export function AgentTestLogin() {
  const [configuration, setConfiguration] = useState<TestLoginConfiguration | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/agent-test-login", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        const value: unknown = await response.json();
        return isConfiguration(value) ? value : null;
      })
      .then(setConfiguration)
      .catch(() => setConfiguration(null));
  }, []);

  async function signIn() {
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/api/agent-test-login", { method: "POST", cache: "no-store" });
      const value: unknown = await response.json();
      if (!response.ok || !hasSessionTokens(value)) throw new Error("Test account sign-in failed.");

      // Convex Auth owns these names. Saving the session tokens exactly as its
      // provider does lets the regular auth provider take over after reload.
      const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
      if (!convexUrl) throw new Error("Convex is not configured.");
      const namespace = convexUrl.replace(/[^a-zA-Z0-9]/g, "");
      localStorage.setItem(`__convexAuthJWT_${namespace}`, value.token);
      localStorage.setItem(`__convexAuthRefreshToken_${namespace}`, value.refreshToken);
      window.location.reload();
    } catch {
      setError("The configured test account could not sign in.");
      setSubmitting(false);
    }
  }

  if (!configuration) return null;

  return (
    <div className="mt-4 border-t border-neutral-200 pt-4">
      <button
        type="button"
        onClick={() => void signIn()}
        disabled={submitting}
        className="w-full rounded-xl bg-[#7a4b2a] py-2 font-semibold text-white hover:bg-[#633b21] disabled:opacity-50"
      >
        {submitting ? "Signing in…" : `Sign in as ${configuration.label}`}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
