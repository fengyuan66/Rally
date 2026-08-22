"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

const STORAGE_KEY = "rallyUserId";

// Stands in for real auth until plan.md M3. Creates one Convex `users` row
// per browser and remembers its id in localStorage across reloads.
export function useDevUser() {
  const [userId, setUserId] = useState<Id<"users"> | null>(null);
  const ensureUser = useMutation(api.users.ensureUser);
  const user = useQuery(api.users.get, userId ? { userId } : "skip");

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as Id<"users"> | null;
    if (stored) {
      setUserId(stored);
    } else {
      ensureUser({}).then((id) => {
        localStorage.setItem(STORAGE_KEY, id);
        setUserId(id);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The stored id pointed at a database that no longer has it (e.g. a
  // `convex dev` reset) — recreate.
  useEffect(() => {
    if (userId && user === null) {
      ensureUser({}).then((id) => {
        localStorage.setItem(STORAGE_KEY, id);
        setUserId(id);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, user]);

  return { userId, user: user ?? null };
}
