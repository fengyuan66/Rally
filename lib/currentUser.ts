"use client";

import { useDevUser } from "./devUser";

// THE IDENTITY SEAM. One hook, used by every component that needs "who am I",
// so real accounts land in one place.
//
// plan.md M3 replaces the development identity with real accounts (Convex
// Auth). That work has not merged to master yet, so this still resolves to the
// localStorage-backed `useDevUser`. When it does merge, reimplement this hook
// on `useAuthActions` / `getAuthUserId` and delete lib/devUser.ts -- no call
// site has to change. The matching server-side notes are in convex/notions.ts
// and convex/idCheck.ts, where `userId` is still an argument rather than an
// authenticated identity.
export function useCurrentUser() {
  return useDevUser();
}
