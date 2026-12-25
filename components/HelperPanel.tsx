"use client";

import { Id } from "@/convex/_generated/dataModel";

/**
 * Turns this feature on in the Notion room (app/notion/[id]/page.tsx). While
 * it is false the room shows nothing at all, so the job that builds the
 * feature only has to edit this file.
 */
export const READY: boolean = false;

export interface HelperPanelProps {
  notionId: Id<"notions">;
  /** The signed-in user, for labelling only: the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** For showing the right controls only: the server is the real gate. */
  isOwner: boolean;
  /** The Notion is over. */
  closed: boolean;
  /** Where to look for places: the user's position, or the meeting point until it is known. */
  location: { lat: number; lng: number };
}

// Placeholder: the robot that uses the planning tools for you.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function HelperPanel(props: HelperPanelProps) {
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Helper</h2>
    </section>
  );
}
