"use client";

import { use, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useDevUser } from "@/lib/devUser";
import { moodById } from "@/lib/moods";

export default function NotionRoom({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const notionId = id as Id<"notions">;
  const router = useRouter();
  const { userId } = useDevUser();

  const data = useQuery(api.notions.get, { notionId });
  const messages = useQuery(api.messages.list, { notionId });
  const send = useMutation(api.messages.send);
  const close = useMutation(api.notions.close);

  const [draft, setDraft] = useState("");

  if (data === undefined || messages === undefined || !userId) {
    return <main className="flex h-dvh items-center justify-center">Loading…</main>;
  }
  if (data === null) {
    return <main className="flex h-dvh items-center justify-center">This Notion doesn&apos;t exist.</main>;
  }

  const { notion, members } = data;
  const isOwner = notion.createdBy === userId;
  const mood = moodById(notion.mood);

  async function handleSend() {
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    await send({ notionId, userId: userId!, body });
  }

  async function handleClose() {
    await close({ notionId, userId: userId! });
    router.push("/");
  }

  return (
    <main className="mx-auto flex h-dvh max-w-lg flex-col p-4">
      <button onClick={() => router.push("/")} className="self-start text-sm text-neutral-500">
        ← map
      </button>

      <header className="mt-2">
        <h1 className="text-xl font-bold">
          {mood?.emoji} {notion.title}
        </h1>
        <p className="text-neutral-600">{notion.blurb}</p>
        <p className="mt-1 text-sm text-neutral-500">
          {notion.placeName} · leave in {notion.leaveInMinutes} min · {notion.walkMinutes}-min walk
        </p>
        <p className="mt-1 text-sm text-neutral-500">
          {notion.state === "closed" ? "Closed" : `Open · ${notion.type}`}
        </p>
      </header>

      <div className="mt-3 flex flex-wrap gap-2">
        {members.map((m) => (
          <span key={m._id} className="rounded-full bg-neutral-100 px-3 py-1 text-sm">
            {m.user?.name ?? "someone"} {m.role === "owner" && "👑"}
          </span>
        ))}
      </div>

      <div className="mt-4 flex-1 space-y-2 overflow-y-auto rounded-xl bg-neutral-50 p-3">
        {messages.length === 0 && <p className="text-sm text-neutral-400">No messages yet.</p>}
        {messages.map((m) => (
          <div key={m._id} className="text-sm">
            <span className="font-semibold">{m.user?.name ?? "someone"}: </span>
            {m.body}
          </div>
        ))}
      </div>

      {notion.state !== "closed" && (
        <div className="mt-3 flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSend()}
            placeholder="Say something…"
            className="flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
          <button onClick={handleSend} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">
            Send
          </button>
        </div>
      )}

      {isOwner && notion.state !== "closed" && (
        <button onClick={handleClose} className="mt-2 w-full rounded-lg border border-red-300 py-2 text-sm font-semibold text-red-600">
          Close this Notion
        </button>
      )}
    </main>
  );
}
