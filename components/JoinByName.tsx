"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { errorText } from "@/lib/errorText";

/**
 * plan.md 3.3: "a user joins a Notion by its name and password, not by a
 * friend request." This is the whole point of the mechanism — no account has
 * to know any other account first.
 */
export function JoinByName() {
  const router = useRouter();
  const joinByName = useMutation(api.notions.joinByName);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleJoin() {
    if (!name.trim() || !password) {
      setError("Both the name and the password, please.");
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const result = await joinByName({ name: name.trim(), password });
      if (result.status === "joined") {
        router.push(`/notion/${result.notionId}`);
        return;
      }
      setError(result.message);
      setJoining(false);
    } catch (cause) {
      setError(errorText(cause, "Couldn’t join that Notion."));
      setJoining(false);
    }
  }

  return (
    <div className="rounded-xl border border-neutral-200 p-3">
      <p className="text-sm font-semibold">Have a name and password?</p>
      <p className="mt-0.5 text-xs text-neutral-500">
        Join a Notion someone told you about, invite link or not.
      </p>
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Notion name"
        className="mt-2 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        aria-label="Notion name"
      />
      <input
        value={password}
        type="password"
        autoComplete="off"
        onChange={(event) => setPassword(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && handleJoin()}
        placeholder="Password"
        className="mt-2 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        aria-label="Notion password"
      />
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <button
        onClick={handleJoin}
        disabled={joining}
        className="mt-2 w-full rounded-xl border border-neutral-300 py-2 text-sm font-semibold disabled:opacity-50"
      >
        {joining ? "Joining…" : "Join by name"}
      </button>
    </div>
  );
}
