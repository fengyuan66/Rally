"use client";

import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { clockTime } from "@/lib/clock";
import { errorText } from "@/lib/errorText";

interface ConnectionsPanelProps {
  notionId: Id<"notions">;
  isOwner: boolean;
}

/**
 * The room's "Connect" tab (plan.md §3.3, M5 — outside connections). An owner
 * pastes a Discord channel webhook URL; Rally can then post the plan to that
 * channel, and optionally forward new room messages. Everyone in the room sees
 * *that* a channel is connected, but only the owner sees controls or the
 * (masked) webhook — the split plan.md 3.3 asks for.
 */
export function ConnectionsPanel({ notionId, isOwner }: ConnectionsPanelProps) {
  const status = useQuery(api.connections.status, { notionId });
  const attach = useMutation(api.connections.attach);
  const detach = useMutation(api.connections.detach);
  const setForwarding = useMutation(api.connections.setForwarding);
  const announce = useAction(api.connections.announce);

  const [endpoint, setEndpoint] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
      setNote(done);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  if (status === undefined) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (status === null) return <p className="text-sm text-neutral-500">This Notion is gone.</p>;

  const connection = status.connection;

  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Discord
        </p>
        <p className="mt-1 text-xs text-neutral-500">
          Post this Notion — its title, place, and invite link — to a Discord channel.
        </p>
      </div>

      {connection ? (
        <div className="rounded-xl border border-neutral-200 p-3">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-green-500" />
            <p className="text-sm font-medium">{connection.label}</p>
          </div>
          {connection.maskedEndpoint && (
            <p className="mt-1 break-all font-mono text-xs text-neutral-500">
              {connection.maskedEndpoint}
            </p>
          )}
          {connection.lastPostedAt && (
            <p className="mt-1 text-xs text-neutral-500">
              Last posted {clockTime(connection.lastPostedAt)}
            </p>
          )}
          {connection.lastError && (
            <p className="mt-1 text-xs text-red-600">Last error: {connection.lastError}</p>
          )}

          {isOwner ? (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        announce({
                          notionId,
                          provider: "discord",
                          appOrigin:
                            typeof window !== "undefined" ? window.location.origin : undefined,
                        }),
                      "Posted to Discord.",
                    )
                  }
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Post the plan now
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(() => detach({ notionId, provider: "discord" }), "Disconnected.")
                  }
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Disconnect
                </button>
              </div>

              <label className="mt-3 flex items-center gap-2 border-t border-neutral-100 pt-3 text-sm">
                <input
                  type="checkbox"
                  checked={connection.forwardMessages}
                  disabled={busy}
                  onChange={(event) =>
                    run(
                      () =>
                        setForwarding({
                          notionId,
                          provider: "discord",
                          forwardMessages: event.target.checked,
                        }),
                      event.target.checked ? "Forwarding on." : "Forwarding off.",
                    )
                  }
                  className="accent-blue-600"
                />
                Forward new room messages to the channel
              </label>
            </>
          ) : (
            <p className="mt-2 text-xs text-neutral-500">
              Only the owner can post to or change this connection.
            </p>
          )}
        </div>
      ) : isOwner ? (
        <div className="rounded-xl border border-neutral-200 p-3">
          <label htmlFor="discord-webhook" className="text-sm font-medium">
            Discord channel webhook URL
          </label>
          <p className="text-xs text-neutral-500">
            In Discord: Channel settings → Integrations → Webhooks → Copy Webhook URL.
          </p>
          <input
            id="discord-webhook"
            type="text"
            value={endpoint}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setEndpoint(event.target.value)}
            placeholder="https://discord.com/api/webhooks/…"
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-xs"
          />
          <button
            disabled={busy || endpoint.trim().length === 0}
            onClick={() =>
              run(async () => {
                await attach({ notionId, provider: "discord", endpoint });
                setEndpoint("");
              }, "Discord connected.")
            }
            className="mt-2 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            Connect Discord
          </button>
        </div>
      ) : (
        <p className="text-xs text-neutral-500">No channel is connected to this Notion.</p>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      {note && <p className="text-sm text-green-700">{note}</p>}
    </div>
  );
}
