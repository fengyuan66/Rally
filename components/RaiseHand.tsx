"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { isUnder18 } from "@/lib/age";
import { useCurrentUser } from "@/lib/currentUser";
import { errorText } from "@/lib/errorText";
import { HAND_TEXT_MAX_LENGTH, OPEN_TO, OpenTo, openToById } from "@/lib/lobby";
import type { LobbyLocation } from "@/lib/lobbyLocation";
import { MOODS } from "@/lib/moods";
import { When, WHENS } from "@/lib/when";

export type MyHand = FunctionReturnType<typeof api.statuses.mine>;

interface RaiseHandProps {
  location: LobbyLocation;
  /** The hand as it is now, or was last time, to start from. */
  hand: MyHand;
  /** Names of the others in the caller's party: the hand is theirs too. */
  partyNames: string[];
  onDone: () => void;
}

/** Raise a hand, or change the one that is up. */
export function RaiseHand({ location, hand, partyNames, onDone }: RaiseHandProps) {
  const { user } = useCurrentUser();
  const raise = useMutation(api.statuses.raise);
  // The server only ever shows them to friends (convex/access.ts), so do not
  // offer what would not happen.
  const friendsOnly = isUnder18(user?.birthDate);
  const choices = OPEN_TO.filter(({ id }) => !friendsOnly || id === "friends" || id === "custom");

  const [mood, setMood] = useState(hand?.mood ?? "surprise");
  const [freeText, setFreeText] = useState(hand?.up ? hand.freeText : "");
  const [when, setWhen] = useState<When>(hand?.up ? hand.when : "now");
  const [openTo, setOpenTo] = useState<OpenTo>(
    choices.some(({ id }) => id === hand?.openTo) ? hand!.openTo : choices[0].id,
  );
  const [picked, setPicked] = useState<Id<"users">[]>(hand?.openToUserIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRaise() {
    setSaving(true);
    setError(null);
    try {
      await raise({
        mood,
        freeText,
        when,
        openTo,
        openToUserIds: openTo === "custom" ? picked : undefined,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...location,
      });
      onDone();
    } catch (cause) {
      setError(errorText(cause));
      setSaving(false);
    }
  }

  const chip = (on: boolean) =>
    `rounded-2xl border-2 px-2 py-2 text-sm font-semibold ${
      on ? "border-blue-600 bg-blue-50 text-blue-800" : "border-neutral-200 text-neutral-700"
    }`;

  return (
    <div className="space-y-5">
      {partyNames.length > 0 && (
        <p className="rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900">
          One hand for all of you: this goes up for {listNames(partyNames)} too.
        </p>
      )}

      <fieldset>
        <legend className="font-semibold">What are you up for?</legend>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {MOODS.map((item) => (
            <button
              key={item.id}
              onClick={() => setMood(item.id)}
              aria-pressed={mood === item.id}
              className={chip(mood === item.id)}
            >
              <span className="block text-2xl">{item.emoji}</span>
              {item.label}
            </button>
          ))}
        </div>
        <input
          value={freeText}
          onChange={(event) => setFreeText(event.target.value)}
          maxLength={HAND_TEXT_MAX_LENGTH}
          aria-label="In a few words"
          placeholder="In a few words: dumplings and a walk?"
          className="mt-2 w-full rounded-xl border border-neutral-300 px-3 py-2.5"
        />
      </fieldset>

      <fieldset>
        <legend className="font-semibold">When?</legend>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {WHENS.map((item) => (
            <button
              key={item.id}
              onClick={() => setWhen(item.id)}
              aria-pressed={when === item.id}
              className={chip(when === item.id)}
            >
              {item.emoji} {item.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-sm text-neutral-500">
          Your hand stays up {WHENS.find((item) => item.id === when)!.until}, then comes down by
          itself.
        </p>
      </fieldset>

      <div>
        <label htmlFor="open-to" className="font-semibold">
          Who is it open to?
        </label>
        <select
          id="open-to"
          value={openTo}
          onChange={(event) => setOpenTo(event.target.value as OpenTo)}
          className="mt-2 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2.5"
        >
          {choices.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-sm text-neutral-500">{openToById(openTo)!.help}</p>
        {openTo === "custom" && <PeoplePicker picked={picked} onChange={setPicked} />}
      </div>

      <div>
        {error && (
          <p role="alert" className="mb-2 text-sm text-red-600">
            {error}
          </p>
        )}
        <button
          onClick={handleRaise}
          disabled={saving || (openTo === "custom" && picked.length === 0)}
          className="w-full rounded-2xl bg-blue-600 py-3 text-lg font-bold text-white disabled:opacity-50"
        >
          {saving ? "One moment…" : hand?.up ? "Save changes" : "✋ Raise my hand"}
        </button>
        <p className="mt-2 text-center text-xs text-neutral-500">
          Others see the part of town you’re in, never the exact spot.
        </p>
      </div>
    </div>
  );
}

/** Friends, and people from Notions you were in, to open a hand to. */
function PeoplePicker({
  picked,
  onChange,
}: {
  picked: Id<"users">[];
  onChange: (ids: Id<"users">[]) => void;
}) {
  const friends = useQuery(api.friends.list)?.friends;
  const met = useQuery(api.friends.met);
  if (!friends || !met) return <p className="mt-2 text-sm text-neutral-500">Loading…</p>;

  const people = [
    ...friends.map((user) => ({ user, from: "friend" })),
    ...met.map(({ user, notionTitle }) => ({ user, from: `from “${notionTitle}”` })),
  ];
  if (people.length === 0) {
    return (
      <p className="mt-2 rounded-xl bg-neutral-100 px-3 py-2 text-sm text-neutral-600">
        Your friends, and people from your past plans, show up here to pick from. There’s nobody
        yet.
      </p>
    );
  }
  return (
    <ul className="mt-2 max-h-52 divide-y divide-neutral-100 overflow-y-auto rounded-xl border border-neutral-200">
      {people.map(({ user, from }) => (
        <li key={user._id}>
          <label className="flex items-center gap-3 px-3 py-2.5">
            <input
              type="checkbox"
              checked={picked.includes(user._id)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...picked, user._id]
                    : picked.filter((id) => id !== user._id),
                )
              }
              className="h-5 w-5 accent-blue-600"
            />
            <span className="font-medium">{user.name}</span>
            <span className="ml-auto truncate text-xs text-neutral-500">{from}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** "Ana", "Ana and Ben", "Ana, Ben and Cat". */
export function listNames(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
