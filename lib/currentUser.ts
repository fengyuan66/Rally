"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

/**
 * The signed-in user, read from the server's view of ctx.auth. Replaces the
 * old lib/devUser.ts, whose id came from localStorage.
 *
 * The client still needs the id — but only to compare against ids already in
 * query results ("is this my ballot?", "am I the owner?"). No mutation takes it
 * as an argument any more; the server derives the caller itself.
 */
export function useCurrentUser() {
  const user = useQuery(api.users.me);
  return { user: user ?? null, userId: user?._id ?? null, loading: user === undefined };
}
