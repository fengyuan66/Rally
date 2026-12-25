"use client";

import { useAction, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { HelperChat } from "@/components/HelperChat";

/**
 * Turns this feature on in the Notion room (app/notion/[id]/page.tsx). While
 * it is false the room shows nothing at all, so the job that builds the
 * feature only has to edit this file.
 */
export const READY: boolean = true;

export interface HelperPanelProps {
  notionId: Id<"notions">;
  /** The signed-in user, for labelling only: the server takes the caller from ctx.auth. */
  userId: Id<"users">;
  /** For showing the right controls only: the server is the real gate. */
  isOwner: boolean;
  /** The Notion is over. */
  closed: boolean;
}

/**
 * The robot that uses the planning tools for you (convex/helper.ts). It looks for
 * places and people around the meeting place, so it never needs your own position.
 */
export function HelperPanel({ notionId, userId, isOwner, closed }: HelperPanelProps) {
  const ask = useAction(api.helper.ask);
  const confirm = useMutation(api.helper.confirm);

  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Helper</h2>
      {closed ? (
        <p className="mt-1 text-sm text-neutral-600">
          This Notion is closed, so there’s nothing left to plan.
        </p>
      ) : (
        <>
          <HelperChat
            talkKey={`${userId}/${notionId}`}
            intro={
              isOwner
                ? "Ask it to plan with you. It asks before it removes something, invites people or changes the plan’s details."
                : "Ask it to plan with you. It can do what you can do here, and asks before it removes something or invites people."
            }
            ideas={[
              "Find people who might like this",
              "Suggest a few stops nearby",
              "Start a vote on where to eat",
            ]}
            onAsk={(messages) =>
              ask({
                notionId,
                messages,
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              })
            }
            onConfirm={(proposal) => confirm({ notionId, proposal })}
          />
          <p className="mt-2 text-xs text-neutral-500">
            Only you see this talk. An outside AI service reads it along with the plan, and with the
            chat if you ask about it.
          </p>
        </>
      )}
    </section>
  );
}
