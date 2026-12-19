"use client";

import { useState } from "react";
import { useAuthActions } from "@convex-dev/auth/react";
import { AgentTestLogin } from "./AgentTestLogin";

// Email + password sign-in / sign-up. Replaces lib/devUser.ts, which minted a
// throwaway `users` row per browser and trusted the client to say who it was.
export function SignIn() {
  const { signIn } = useAuthActions();
  const [flow, setFlow] = useState<"signIn" | "signUp">("signIn");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const formData = new FormData(event.currentTarget);
    formData.set("flow", flow);
    try {
      await signIn("password", formData);
    } catch {
      // Deliberately vague: a precise message would say whether an email is
      // already registered.
      setError(
        flow === "signIn"
          ? "That email and password didn't match. Check them and try again."
          : "Could not create that account. The email may already be in use.",
      );
      setSubmitting(false);
    }
  }

  return (
    <main className="flex h-dvh items-center justify-center bg-neutral-100 p-6">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl">
        <h1 className="text-2xl font-bold">Rally</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {flow === "signIn"
            ? "Sign in to see who's down for something near you."
            : "Create an account to start rallying."}
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3">
          {flow === "signUp" && (
            <div>
              <label htmlFor="name" className="text-sm font-semibold">
                Display name
              </label>
              <input
                id="name"
                name="name"
                autoComplete="nickname"
                placeholder="what people see on the map"
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
              />
            </div>
          )}
          <div>
            <label htmlFor="email" className="text-sm font-semibold">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="password" className="text-sm font-semibold">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete={flow === "signIn" ? "current-password" : "new-password"}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
          >
            {submitting ? "…" : flow === "signIn" ? "Sign in" : "Create account"}
          </button>
        </form>

        <button
          onClick={() => {
            setFlow(flow === "signIn" ? "signUp" : "signIn");
            setError(null);
          }}
          className="mt-4 w-full text-sm text-blue-700 underline"
        >
          {flow === "signIn" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
        {flow === "signIn" && <AgentTestLogin />}
      </div>
    </main>
  );
}
