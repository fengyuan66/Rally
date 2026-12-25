// What the Lobby's screens and the server (convex/lobby.ts, statuses.ts,
// parties.ts) must agree on.

/** The few words on a raised hand. */
export const HAND_TEXT_MAX_LENGTH = 140;

/** The most people in one party. */
export const PARTY_MAX = 10;

/** Someone looking around says so this often while the Lobby is open. */
export const VISIT_BEAT_MS = 60_000;

export type OpenTo = "anyone" | "friends" | "strangers" | "custom";

/** Who a raised hand can be open to. `short` fits "open to …". */
export const OPEN_TO: { id: OpenTo; label: string; short: string; help: string }[] = [
  {
    id: "anyone",
    label: "Anyone",
    short: "anyone",
    help: "Friends and new people can see your hand and invite you.",
  },
  {
    id: "friends",
    label: "Friends only",
    short: "friends only",
    help: "Hidden from everyone who isn’t your friend.",
  },
  {
    id: "strangers",
    label: "New people only",
    short: "new people only",
    help: "Hidden from your friends. For when you want to meet someone new.",
  },
  {
    id: "custom",
    label: "People I pick",
    short: "people you picked",
    help: "Only the people on your list can see your hand.",
  },
];

export function openToById(id: string) {
  return OPEN_TO.find((choice) => choice.id === id);
}
