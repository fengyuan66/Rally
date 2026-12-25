"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import type { Proposal } from "@/convex/helper";
import { errorText } from "@/lib/errorText";

/** What came of one message: words, and then what the server says really happened. */
export interface HelperTurn {
  say: string;
  did: string[];
  refused: string[];
  waiting?: { text: string; proposal: Proposal }[];
}
export interface HelperMessage {
  from: "me" | "helper";
  text: string;
}

type Waiting = { text: string; proposal: Proposal; answer?: string };
type Entry =
  | { from: "me"; text: string }
  | { from: "helper"; text: string; did: string[]; refused: string[]; waiting: Waiting[] }
  | { from: "trouble"; text: string };

/** How much of the talk goes back to the server with each message. */
const MESSAGES_SENT = 10;

// The talk lives in this tab only, so that looking at another part of the room and
// coming back does not lose it. It is never stored.
const talks = new Map<string, Entry[]>();

interface HelperChatProps {
  /** One talk per key. Include the person, in case someone else signs in here. */
  talkKey: string;
  intro: string;
  /** Things to tap to begin with. */
  ideas: string[];
  onAsk: (messages: HelperMessage[]) => Promise<HelperTurn>;
  /** Does something the helper asked about first. Returns what happened. */
  onConfirm?: (proposal: Proposal) => Promise<string>;
}

/** Talking with the helper robot. The room and the create form both use it. */
export function HelperChat({ talkKey, intro, ideas, onAsk, onConfirm }: HelperChatProps) {
  const [entries, setEntries] = useState<Entry[]>(() => talks.get(talkKey) ?? []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  function update(change: (entries: Entry[]) => Entry[]) {
    const next = change(talks.get(talkKey) ?? []);
    talks.set(talkKey, next);
    setEntries(next);
  }

  useEffect(() => {
    if (entries.length > 0) end.current?.scrollIntoView({ block: "nearest" });
  }, [entries, busy]);

  async function handleAsk(words: string) {
    const said = words.trim();
    if (!said || busy) return;
    setText("");
    setBusy(true);
    update((all) => [...all, { from: "me", text: said }]);
    try {
      const messages = (talks.get(talkKey) ?? []).flatMap((entry): HelperMessage[] => {
        if (entry.from === "me") return [entry];
        if (entry.from === "trouble") return [];
        // So it knows what came of its last answer.
        return [{ from: "helper", text: [entry.text, ...entry.did, ...entry.refused].join(" ") }];
      });
      const turn = await onAsk(messages.slice(-MESSAGES_SENT));
      update((all) => [
        ...all,
        {
          from: "helper",
          text: turn.say,
          did: turn.did,
          refused: turn.refused,
          waiting: turn.waiting ?? [],
        },
      ]);
    } catch (cause) {
      update((all) => [
        ...all,
        { from: "trouble", text: errorText(cause, "The helper couldn’t answer. Try again.") },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function handleAnswer(waiting: Waiting, yes: boolean) {
    const answered = (answer: string) =>
      update((all) =>
        all.map((entry) =>
          entry.from === "helper"
            ? {
                ...entry,
                waiting: entry.waiting.map((item) =>
                  item.proposal === waiting.proposal ? { ...item, answer } : item,
                ),
              }
            : entry,
        ),
      );
    if (!yes || !onConfirm) return answered("Left as it was.");
    setBusy(true);
    try {
      answered(await onConfirm(waiting.proposal));
    } catch (cause) {
      answered(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void handleAsk(text);
  }

  return (
    <div>
      <p className="text-sm text-neutral-600">{intro}</p>
      {entries.length === 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {ideas.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => void handleAsk(idea)}
              disabled={busy}
              className="rounded-full border border-violet-300 bg-violet-50 px-3 py-1.5 text-left text-sm text-violet-900 hover:bg-violet-100 disabled:opacity-50"
            >
              {idea}
            </button>
          ))}
        </div>
      )}

      {(entries.length > 0 || busy) && (
        <div aria-live="polite" className="mt-3 space-y-2">
          {entries.map((entry, index) =>
            entry.from === "me" ? (
              <p
                key={index}
                className="ml-8 w-fit max-w-full justify-self-end whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-blue-600 px-3 py-2 text-sm text-white"
              >
                {entry.text}
              </p>
            ) : entry.from === "trouble" ? (
              <p key={index} role="alert" className="text-sm text-red-600">
                {entry.text}
              </p>
            ) : (
              <div key={index} className="mr-4 space-y-2 rounded-2xl rounded-bl-sm bg-neutral-100 px-3 py-2 text-sm">
                {entry.text && <p className="whitespace-pre-wrap break-words">🤖 {entry.text}</p>}
                {(entry.did.length > 0 || entry.refused.length > 0) && (
                  <ul className="space-y-1">
                    {entry.did.map((line, i) => (
                      <li key={`did-${i}`} className="break-words text-green-800">
                        ✓ {line}
                      </li>
                    ))}
                    {entry.refused.map((line, i) => (
                      <li key={`refused-${i}`} className="break-words text-red-700">
                        ✕ {line}
                      </li>
                    ))}
                  </ul>
                )}
                {entry.waiting.map((waiting, i) => (
                  <div key={i} className="rounded-xl border border-violet-200 bg-white p-2">
                    <p className="break-words font-medium">{waiting.text}</p>
                    {waiting.answer ? (
                      <p className="mt-1 break-words text-neutral-600">{waiting.answer}</p>
                    ) : (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleAnswer(waiting, true)}
                          disabled={busy}
                          className="flex-1 rounded-lg bg-violet-600 py-1.5 font-semibold text-white disabled:opacity-50"
                        >
                          Yes, do it
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAnswer(waiting, false)}
                          disabled={busy}
                          className="flex-1 rounded-lg border border-neutral-300 py-1.5 font-semibold disabled:opacity-50"
                        >
                          No, leave it
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ),
          )}
          {busy && <p className="text-sm text-neutral-500">🤖 One moment…</p>}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={600}
          placeholder="Tell the helper what to do"
          aria-label="Message to the helper"
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Send
        </button>
      </form>
      {/* Whatever frame this is in does the scrolling. */}
      <div ref={end} />
    </div>
  );
}
