"use client";

import { Id } from "@/convex/_generated/dataModel";

/**
 * Turns this feature on in the Notion room (app/notion/[id]/page.tsx). While
 * it is false the room shows nothing at all, so the job that builds the
 * feature only has to edit this file.
 */
export const READY: boolean = false;

export interface SafehandPanelProps {
  notionId: Id<"notions">;
  /** The signed-in user, for labelling only: the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** For showing the right controls only: the server is the real gate. */
  isOwner: boolean;
  /** The Notion is over. */
  closed: boolean;
}

// Placeholder: a timer that alerts someone if you do not check in.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function SafehandPanel(props: SafehandPanelProps) {
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Safehand</h2>
    </section>
  );
}
