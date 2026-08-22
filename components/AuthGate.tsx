"use client";

import { ReactNode } from "react";
import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { SignIn } from "./SignIn";

// Every Rally screen needs a caller identity, so the whole app sits behind
// this. Anything inside it can assume `api.users.me` resolves to a real user.
export function AuthGate({ children }: { children: ReactNode }) {
  return (
    <>
      <AuthLoading>
        <main className="flex h-dvh items-center justify-center text-neutral-500">Loading…</main>
      </AuthLoading>
      <Unauthenticated>
        <SignIn />
      </Unauthenticated>
      <Authenticated>{children}</Authenticated>
    </>
  );
}
