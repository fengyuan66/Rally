"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { CopyNotion } from "@/components/CopyNotion";
import { clockTime } from "@/components/MinimumNote";
import { SafetyNote } from "@/components/SafetyNote";
import { errorText } from "@/lib/errorText";
import { moodById } from "@/lib/moods";

type Invite = FunctionReturnType<typeof api.invites.mine>[number];

function whoInvited(invite: Invite): string {
  const name = invite.from?.name ?? "Someone";
  if (invite.sentBy === "robot") return "🤖 A Rally robot thought of you";
  if (invite.sentBy === "helper") return `🤖 Rally’s helper invites you for ${name}`;
  return `${name} invites you`;
}

/** One invite, with its answer buttons. The Lobby shows these too. */
export function InviteCard({ invite }: { invite: Invite }) {
  const router = useRouter();
  const respond = useMutation(api.invites.respond);
  const [answering, setAnswering] = useState(false);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { notion } = invite;

  async function answer(yes: boolean) {
    setAnswering(true);
    setError(null);
    try {
      const notionId = await respond({ inviteId: invite._id, yes });
      if (notionId) router.push(`/notion/${notionId}`);
    } catch (cause) {
      setError(errorText(cause));
      setAnswering(false);
    }
  }

  return (
    <li className="rounded-xl border border-violet-200 bg-violet-50/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-violet-700">{whoInvited(invite)}</p>
        {invite.sponsored && (
          <span className="shrink-0 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
            📣 Sponsored
          </span>
        )}
      </div>
      {notion && (
        <>
          <p className="mt-1 font-semibold">
            {moodById(notion.mood)?.emoji} {notion.title}
          </p>
          {notion.blurb && <p className="text-sm text-neutral-600">{notion.blurb}</p>}
          <p className="mt-1 text-xs text-neutral-500">
            📍 {notion.placeName}
            {notion.placeAddress ? ` · ${notion.placeAddress}` : ""}
          </p>
          {notion.startsAt !== null && (
            <p className="text-xs text-neutral-500">
              🕒 {new Date(notion.startsAt).toLocaleString()}
            </p>
          )}
          {notion.minimum && (
            <p className="text-xs text-neutral-500">
              ⏳ Only happens if {notion.minimum.people} people are in by{" "}
              {clockTime(notion.minimum.answerBy)}
            </p>
          )}
          {notion.houseRules && (
            <p className="text-xs text-neutral-500">📋 {notion.houseRules}</p>
          )}
        </>
      )}
      <p className="text-xs text-neutral-500">
        👥{" "}
        {invite.memberNames.length > 0
          ? invite.memberNames.join(", ")
          : invite.memberCount > 0
            ? `${invite.memberCount} in`
            : "Nobody yet. Say yes first and you run it."}
      </p>
      {invite.reason && <p className="mt-1 text-sm italic text-neutral-600">“{invite.reason}”</p>}
      {invite.safetyNote && <SafetyNote />}
      {(error ?? invite.refusal) && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error ?? invite.refusal}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          onClick={() => answer(true)}
          disabled={answering || invite.refusal !== null}
          className="flex-1 rounded-xl bg-blue-600 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          Yes, I’m in
        </button>
        <button
          onClick={() => answer(false)}
          disabled={answering}
          className="flex-1 rounded-xl border border-neutral-300 bg-white py-1.5 text-sm font-semibold disabled:opacity-50"
        >
          No thanks
        </button>
        {notion && (
          <button
            onClick={() => setCopying(true)}
            disabled={answering}
            className="flex-1 whitespace-nowrap rounded-xl border border-violet-300 bg-white px-2 py-1.5 text-sm font-semibold text-violet-700 disabled:opacity-50"
          >
            Copy it
          </button>
        )}
      </div>
      {copying && <CopyNotion inviteId={invite._id} onClose={() => setCopying(false)} />}
    </li>
  );
}

/** Invites to answer, then notices. Opening it marks the notices as read. */
export function InboxPanel() {
  const router = useRouter();
  const invites = useQuery(api.invites.mine);
  const notices = useQuery(api.notifications.list);
  const markAllRead = useMutation(api.notifications.markAllRead);

  const hasUnread = notices?.some((notice) => !notice.read) ?? false;
  useEffect(() => {
    if (hasUnread) void markAllRead();
  }, [hasUnread, markAllRead]);

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="font-semibold">Inbox</p>
      {(invites === undefined || notices === undefined) && (
        <p className="mt-2 text-sm text-neutral-500">Loading…</p>
      )}
      {invites && invites.length > 0 && (
        <ul className="mt-2 space-y-2">
          {invites.map((invite) => (
            <InviteCard key={invite._id} invite={invite} />
          ))}
        </ul>
      )}
      {notices && notices.length > 0 && (
        <ul className="mt-3 divide-y divide-neutral-100">
          {notices.map((notice) => (
            <li key={notice._id} className="py-2">
              {notice.link ? (
                <button
                  onClick={() => router.push(notice.link!)}
                  className="text-left text-sm hover:underline"
                >
                  {notice.text}
                </button>
              ) : (
                <p className="text-sm">{notice.text}</p>
              )}
              <p className="text-xs text-neutral-400">
                {new Date(notice.createdAt).toLocaleString()}
              </p>
            </li>
          ))}
        </ul>
      )}
      {invites?.length === 0 && notices?.length === 0 && (
        <p className="mt-2 text-sm text-neutral-500">
          Nothing yet. Invites and news from friends show up here.
        </p>
      )}
    </div>
  );
}
