"use client";

import { ReactNode, useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import type { PublicProfile } from "@/convex/identity";
import { errorText } from "@/lib/errorText";

const primary =
  "rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50";
const secondary =
  "rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-semibold disabled:opacity-50";

/**
 * Friends, requests, blocking, and the personal friend link. There is no search:
 * people are added by link or code, or from a Notion you were in together.
 */
export function FriendsPanel() {
  const router = useRouter();
  const data = useQuery(api.friends.list);
  const met = useQuery(api.friends.met);
  const blocked = useQuery(api.friends.listBlocked);
  const code = useQuery(api.friends.myCode);
  const following = useQuery(api.supervision.following);

  const makeCode = useMutation(api.friends.makeCode);
  const request = useMutation(api.friends.request);
  const accept = useMutation(api.friends.accept);
  const decline = useMutation(api.friends.decline);
  const remove = useMutation(api.friends.remove);
  const block = useMutation(api.friends.block);
  const unblock = useMutation(api.friends.unblock);

  const [typedCode, setTypedCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Removing and blocking ask once more, in place of the buttons.
  const [confirming, setConfirming] = useState<{ id: Id<"users">; what: "remove" | "block" } | null>(
    null,
  );
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  async function handleBlock(user: PublicProfile) {
    const shared = await block({ userId: user._id });
    setNote(
      shared.length === 0
        ? `You blocked ${user.name}. They aren’t told.`
        : `You blocked ${user.name}. You’re both still in ${shared
            .map((plan) => `“${plan.title}”`)
            .join(", ")}, so you may want to leave.`,
    );
  }

  async function handleCopy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      // The link is selectable, so it can still be copied by hand.
    }
  }

  function row(user: PublicProfile, buttons: ReactNode, detail?: string) {
    const question =
      confirming?.id === user._id
        ? confirming.what === "block"
          ? `Block ${user.name}? You won’t see each other or be put in plans together.`
          : `Remove ${user.name} as a friend?`
        : null;
    return (
      <li key={user._id} className="py-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{user.name}</span>
            {detail && <span className="block truncate text-xs text-neutral-500">{detail}</span>}
          </span>
          {!question && <span className="flex shrink-0 gap-1">{buttons}</span>}
        </div>
        {question && (
          <div className="mt-1 rounded-lg bg-neutral-50 p-2">
            <p className="text-xs text-neutral-700">{question}</p>
            <div className="mt-1.5 flex gap-1">
              <button
                disabled={busy}
                onClick={() =>
                  run(() =>
                    confirming!.what === "block" ? handleBlock(user) : remove({ userId: user._id }),
                  )
                }
                className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
              >
                {confirming!.what === "block" ? "Block" : "Remove"}
              </button>
              <button disabled={busy} onClick={() => setConfirming(null)} className={secondary}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </li>
    );
  }

  const blockButton = (user: PublicProfile) => (
    <button
      disabled={busy}
      onClick={() => setConfirming({ id: user._id, what: "block" })}
      className={secondary}
    >
      Block
    </button>
  );

  const heading = "text-xs font-semibold uppercase tracking-wide text-neutral-500";
  const link = code && origin ? `${origin}/friend/${code}` : "";

  return (
    <div className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="rounded-lg bg-neutral-100 px-3 py-2 text-sm">
          {note}
        </p>
      )}

      {following && following.length > 0 && (
        <section>
          <p className={heading}>Following along</p>
          <ul>
            {following.map((s) => (
              <li key={s._id} className="py-1.5">
                <Link href={`/supervision/${s._id}`} className="block hover:underline">
                  <span className="block truncate text-sm font-medium">
                    {s.name} · {s.title}
                  </span>
                  <span
                    className={`block text-xs ${s.late ? "font-semibold text-red-600" : "text-neutral-500"}`}
                  >
                    {s.late
                      ? "Late to report"
                      : s.homeSafe
                        ? "Home safe"
                        : {
                            asked: "Asks you to follow along",
                            accepted: "Not started yet",
                            active: "On now",
                            ended: "The plan is over, not home safe yet",
                            declined: "",
                          }[s.state]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && data.received.length > 0 && (
        <section>
          <p className={heading}>Wants to be friends</p>
          <ul>
            {data.received.map((user) =>
              row(
                user,
                <>
                  <button
                    disabled={busy}
                    onClick={() => run(() => accept({ userId: user._id }))}
                    className={primary}
                  >
                    Accept
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => run(() => decline({ userId: user._id }))}
                    className={secondary}
                  >
                    Decline
                  </button>
                  {blockButton(user)}
                </>,
              ),
            )}
          </ul>
        </section>
      )}

      <section>
        <p className={heading}>Friends</p>
        {data === undefined && <p className="mt-1 text-sm text-neutral-500">Loading…</p>}
        {data?.friends.length === 0 && (
          <p className="mt-1 text-sm text-neutral-500">
            Nobody yet. Send someone your friend link to get started.
          </p>
        )}
        <ul>
          {data?.friends.map((user) =>
            row(
              user,
              <>
                <button
                  disabled={busy}
                  onClick={() => setConfirming({ id: user._id, what: "remove" })}
                  className={secondary}
                >
                  Remove
                </button>
                {blockButton(user)}
              </>,
            ),
          )}
          {data?.sent.map((user) =>
            row(
              user,
              <>
                <span className="self-center text-xs text-neutral-500">Request sent</span>
                {blockButton(user)}
              </>,
            ),
          )}
        </ul>
      </section>

      <section>
        <p className={heading}>Your friend link</p>
        <p className="mt-1 text-xs text-neutral-500">
          Whoever opens it can ask to be your friend. You still say yes or no.
        </p>
        {code ? (
          <>
            <div className="mt-1 flex gap-2">
              <input
                readOnly
                value={link}
                onFocus={(event) => event.currentTarget.select()}
                aria-label="Your friend link"
                className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-2 py-1.5 text-xs"
              />
              <button onClick={() => handleCopy(link)} className={primary}>
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              Or read out the code: <span className="font-mono font-semibold">{code}</span>
            </p>
            <button
              disabled={busy}
              onClick={() => run(() => makeCode({ replace: true }))}
              className="mt-1 text-xs font-semibold text-neutral-500 underline disabled:opacity-50"
            >
              Replace this link
            </button>
          </>
        ) : (
          <button
            disabled={busy || code === undefined}
            onClick={() => run(() => makeCode({}))}
            className={`${primary} mt-1`}
          >
            Get my friend link
          </button>
        )}
      </section>

      <section>
        <label htmlFor="friend-code" className={heading}>
          Have someone’s code?
        </label>
        <form
          className="mt-1 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            // Accepts the whole link as well as the bare code.
            const pasted = typedCode.trim().split("/").pop() ?? "";
            if (pasted) router.push(`/friend/${encodeURIComponent(pasted)}`);
          }}
        >
          <input
            id="friend-code"
            value={typedCode}
            onChange={(event) => setTypedCode(event.target.value)}
            placeholder="Friend link or code"
            className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
          />
          <button type="submit" className={secondary}>
            Find
          </button>
        </form>
      </section>

      {met && met.length > 0 && (
        <section>
          <p className={heading}>From your Notions</p>
          <ul>
            {met.map(({ user, notionTitle }) =>
              row(
                user,
                <>
                  <button
                    disabled={busy}
                    onClick={() => run(() => request({ userId: user._id }))}
                    className={primary}
                  >
                    Add friend
                  </button>
                  {blockButton(user)}
                </>,
                notionTitle,
              ),
            )}
          </ul>
        </section>
      )}

      {blocked && blocked.length > 0 && (
        <section>
          <p className={heading}>Blocked</p>
          <ul>
            {blocked.map((user) =>
              row(
                user,
                <button
                  disabled={busy}
                  onClick={() => run(() => unblock({ userId: user._id }))}
                  className={secondary}
                >
                  Unblock
                </button>,
              ),
            )}
          </ul>
        </section>
      )}
    </div>
  );
}
