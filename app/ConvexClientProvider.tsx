"use client";

import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import { ReactNode } from "react";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

const convex = convexUrl ? new ConvexReactClient(convexUrl) : null;

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  if (!convex) {
    return (
      <div className="flex h-dvh items-center justify-center p-8 text-center text-neutral-600">
        NEXT_PUBLIC_CONVEX_URL is not set. Run `npx convex dev` and copy the URL into .env.local.
      </div>
    );
  }
  // ConvexAuthProvider (not ConvexProvider) so every query and mutation carries
  // the signed-in user's token — that token is what ctx.auth reads on the
  // server, and it is now the only source of caller identity (plan.md M3).
  return <ConvexAuthProvider client={convex}>{children}</ConvexAuthProvider>;
}
