import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, MutationCtx, query, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { areFriends, friendshipBetween, isBlocked, loadCircle } from "./access";
import { requireMember, requireUserId } from "./identity";
import { hasEnded } from "./membership";
import { notify } from "./notifications";

// Supervision mode: someone going out shares their plan with a friend, who
// follows along like air traffic control. The rules:
//
// - Only the supervised person starts it. They always see that it is on, and can
//   stop it at any time, which tells the supervisor.
// - The supervisor sees the plan, the reports, the chat between the two, and the
//   location while it is shared. Nothing else from the room.
// - It ends when the Notion does, when the supervised person leaves it, or when
//   the two stop being friends. `standingOf` works that out on every read and
//   write, so closing, leaving, removing or blocking counts at once without those
//   functions knowing about supervision. `watch` then writes it down and tells
//   both people, within a minute.
// - "Home safe" can still be reported for a while after the plan is over.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long after the plan is over "home safe" can still be reported. */
export const HOME_SAFE_WINDOW_MS = 12 * HOUR;
/** Supervision of a plan with no end time stops this long after it began. */
export const NO_END_TIME_MS = DAY;
/** How long positions are kept. */
export const LOCATION_KEPT_MS = 60 * DAY;
/** Positions closer together than this are dropped, e.g. from two open tabs. */
const LOCATION_MIN_GAP_MS = 10 * 1000;
const LOCATION_DELETE_BATCH = 500;

/** How often a supervision is checked for having ended. */
const WATCH_ACTIVE_MS = MINUTE;
const WATCH_WAITING_MS = HOUR;

const MAX_REPORTS = 200;
const MAX_REPORT_AHEAD_MS = 30 * DAY;
const MESSAGE_MAX_LENGTH = 1000;
const MESSAGES_SHOWN = 200;
const STOPS_SHOWN = 100;
const PEOPLE_SHOWN = 200;
const LIST_LIMIT = 50;
/** How many past supervisions are looked through for ones just over. */
const RECENT_LIMIT = 10;

type Ctx = QueryCtx | MutationCtx;
type Supervision = Doc<"supervisions">;
type Report = Doc<"supervisionReports">;
type EndReason = NonNullable<Supervision["endReason"]>;
type Role = "supervised" | "supervisor";

const kindValidator = v.union(
  v.literal("arrived"),
  v.literal("moving_on"),
  v.literal("heading_home"),
  v.literal("home_safe"),
);

const REPORT_NAME: Record<Report["kind"], string> = {
  arrived: "arrived",
  moving_on: "moving on",
  heading_home: "heading home",
  home_safe: "home safe",
};
/** A later step makes reports still due for an earlier one pointless. */
const STEP: Record<Report["kind"], number> = {
  arrived: 0,
  moving_on: 0,
  heading_home: 1,
  home_safe: 2,
};

// ---------------------------------------------------------------------------
// Where a supervision stands right now
// ---------------------------------------------------------------------------

type Standing = { state: Supervision["state"]; reason: EndReason | null; endedAt: number | null };

/** When supervision of this plan stops by itself. */
function overAt(row: Supervision, notion: Doc<"notions">): number {
  const began = Math.max(row.startedAt ?? row.createdAt, notion.startsAt ?? 0);
  return notion.endsAt ?? began + NO_END_TIME_MS;
}

/**
 * The state that counts, whatever the row says. A friendship or membership newer
 * than the supervision is not the one it was agreed under, so making up or
 * rejoining never switches it back on.
 *
 * It reads the clock inside queries, which Convex advises against. The time must
 * not come from the client here, and `watch` changes the row when it runs out,
 * which refreshes every open page.
 */
async function standingOf(ctx: Ctx, row: Supervision): Promise<Standing> {
  const now = Date.now();
  const ended = (reason: EndReason, endedAt = now): Standing => ({
    state: "ended",
    reason,
    endedAt: row.endedAt ?? endedAt,
  });

  const friendship = await friendshipBetween(ctx, row.supervisedId, row.supervisorId);
  if (
    friendship?.state !== "accepted" ||
    friendship._creationTime > row._creationTime ||
    (await isBlocked(ctx, row.supervisedId, row.supervisorId))
  ) {
    return ended("not_friends");
  }
  if (row.state === "ended") return ended(row.endReason ?? "stopped");
  if (row.state === "declined") return { state: "declined", reason: null, endedAt: null };

  const notion = await ctx.db.get(row.notionId);
  if (!notion || notion.state === "closed" || notion.planState === "fell_through") {
    return ended("plan_over");
  }
  if (!(await isStillIn(ctx, row))) return ended("left");
  if (overAt(row, notion) <= now) return ended("plan_over", overAt(row, notion));
  return { state: row.state, reason: null, endedAt: null };
}

/** Is the supervised person in the Notion, without having left since? */
async function isStillIn(ctx: Ctx, row: Supervision): Promise<boolean> {
  const membership = await ctx.db
    .query("members")
    .withIndex("by_notion_and_user", (q) =>
      q.eq("notionId", row.notionId).eq("userId", row.supervisedId),
    )
    .unique();
  return membership !== null && membership._creationTime <= row._creationTime;
}

async function reportsOf(ctx: Ctx, row: Supervision): Promise<Report[]> {
  return await ctx.db
    .query("supervisionReports")
    .withIndex("by_supervision", (q) => q.eq("supervisionId", row._id))
    .take(MAX_REPORTS);
}

/** Until when "home safe" can be reported after the end, or null if it cannot. */
function homeSafeUntil(row: Supervision, standing: Standing, reports: Report[]): number | null {
  if (standing.state !== "ended" || row.startedAt === undefined) return null;
  if (standing.reason !== "plan_over" && standing.reason !== "left") return null;
  const due = reports.filter((r) => r.kind === "home_safe").map((r) => r.dueAt ?? 0);
  return Math.max(standing.endedAt ?? 0, ...due) + HOME_SAFE_WINDOW_MS;
}

/** Late, with nothing heard since it was due. */
function isLate(report: Report, reports: Report[]): boolean {
  return (
    report.state === "late" &&
    !reports.some((r) => r.state === "made" && (r.madeAt ?? 0) > (report.dueAt ?? 0))
  );
}

/**
 * The caller's side of one supervision, or null if they are neither of the two.
 * `open`: whether the plan, reports and chat may be read. That is while it is on,
 * and then only while "home safe" can still come in.
 */
async function sideOf(ctx: Ctx, row: Supervision | null, userId: Id<"users">) {
  if (!row || (row.supervisedId !== userId && row.supervisorId !== userId)) return null;
  const role: Role = row.supervisedId === userId ? "supervised" : "supervisor";
  const standing = await standingOf(ctx, row);
  const reports = await reportsOf(ctx, row);
  const until = homeSafeUntil(row, standing, reports);
  const waiting = until !== null && until > Date.now();
  return {
    row,
    role,
    standing,
    reports,
    homeSafeUntil: waiting ? until : null,
    open: standing.state === "active" || waiting,
  };
}
type Side = NonNullable<Awaited<ReturnType<typeof sideOf>>>;

async function nameOf(ctx: Ctx, userId: Id<"users">): Promise<string> {
  return (await ctx.db.get(userId))?.name ?? "Someone";
}

async function titleOf(ctx: Ctx, row: Supervision): Promise<string> {
  return (await ctx.db.get(row.notionId))?.title ?? "a plan";
}

const linkTo = (row: Supervision) => `/supervision/${row._id}`;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** All the supervisor learns about the room: where, the stops, and first names. */
async function planOf(ctx: Ctx, row: Supervision, notion: Doc<"notions">) {
  const stops = await ctx.db
    .query("tripItems")
    .withIndex("by_notion", (q) => q.eq("notionId", notion._id))
    .take(STOPS_SHOWN);
  const members = await ctx.db
    .query("members")
    .withIndex("by_notion", (q) => q.eq("notionId", notion._id))
    .take(PEOPLE_SHOWN);
  const { blocked } = await loadCircle(ctx, row.supervisorId);
  return {
    placeName: notion.placeName,
    placeAddress: notion.placeAddress ?? null,
    lat: notion.lat,
    lng: notion.lng,
    stops: stops
      .sort((a, b) => a.order - b.order)
      .map((s) => ({
        _id: s._id,
        label: s.label,
        timeLabel: s.timeLabel,
        placeName: s.placeName ?? null,
        lat: s.lat ?? null,
        lng: s.lng ?? null,
      })),
    // Someone the supervisor blocked, or who blocked them, has no name.
    going: await Promise.all(
      members.map(async ({ userId }) => {
        const name = blocked.has(userId) ? undefined : (await ctx.db.get(userId))?.name;
        return name?.trim().split(/\s+/)[0] || "someone";
      }),
    ),
  };
}

async function viewOf(ctx: Ctx, side: Side) {
  const { row, role, standing, reports, open } = side;
  const notion = await ctx.db.get(row.notionId);
  const otherId = role === "supervised" ? row.supervisorId : row.supervisedId;
  const together = standing.reason !== "not_friends";
  const isOn = standing.state === "active";
  const stopNames = new Map<string, string>();
  const plan = open && notion && (await isStillIn(ctx, row)) ? await planOf(ctx, row, notion) : null;
  for (const stop of plan?.stops ?? []) stopNames.set(stop._id, stop.label);

  return {
    _id: row._id,
    role,
    // Only the supervised person is in the room, so only they get its address.
    notionId: role === "supervised" ? row.notionId : null,
    title: notion?.title ?? "a plan",
    // Not given once they are no longer friends. It never says who ended that.
    otherName: together ? await nameOf(ctx, otherId) : null,
    state: standing.state,
    endReason: together ? standing.reason : null,
    startedAt: row.startedAt ?? null,
    endedAt: standing.endedAt,
    startsAt: together ? (notion?.startsAt ?? null) : null,
    // When it stops by itself, and whether that is the plan's own end time.
    overAt: isOn && notion ? overAt(row, notion) : null,
    hasEndTime: notion?.endsAt !== undefined,
    shareLocation: isOn && row.shareLocation,
    homeSafeUntil: side.homeSafeUntil,
    plan,
    reports: open
      ? reports
          .map((r) => ({
            _id: r._id,
            kind: r.kind,
            state: r.state,
            dueAt: r.dueAt ?? null,
            madeAt: r.madeAt ?? null,
            late: isLate(r, reports),
            tripItemId: r.tripItemId ?? null,
            stopName: (r.tripItemId && stopNames.get(r.tripItemId)) ?? null,
          }))
          .sort((a, b) => (a.madeAt ?? a.dueAt ?? 0) - (b.madeAt ?? b.dueAt ?? 0))
      : [],
  };
}

/** One supervision, for either of the two people in it. Null for anyone else. */
export const get = query({
  args: { supervisionId: v.string() },
  handler: async (ctx, { supervisionId }) => {
    const userId = await requireUserId(ctx);
    const id = ctx.db.normalizeId("supervisions", supervisionId);
    const side = await sideOf(ctx, id && (await ctx.db.get(id)), userId);
    return side && (await viewOf(ctx, side));
  },
});

/** The caller's own latest supervision in this Notion, for the room's Safety tab. */
export const mine = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    const userId = await requireUserId(ctx);
    const side = await sideOf(ctx, await latest(ctx, notionId, userId), userId);
    return side && (await viewOf(ctx, side));
  },
});

async function latest(ctx: Ctx, notionId: Id<"notions">, supervisedId: Id<"users">) {
  return await ctx.db
    .query("supervisions")
    .withIndex("by_notion_and_supervised", (q) =>
      q.eq("notionId", notionId).eq("supervisedId", supervisedId),
    )
    .order("desc")
    .first();
}

/**
 * The last known position, for the supervisor only, and only while supervision is
 * on and the location is shared. Older positions are kept but shown to nobody.
 */
export const location = query({
  args: { supervisionId: v.id("supervisions") },
  handler: async (ctx, { supervisionId }) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get(supervisionId);
    if (!row || row.supervisorId !== userId || !row.shareLocation) return null;
    if ((await standingOf(ctx, row)).state !== "active") return null;
    const last = await lastLocation(ctx, supervisionId);
    return last && {
      lat: last.lat,
      lng: last.lng,
      accuracyMeters: last.accuracyMeters ?? null,
      recordedAt: last.recordedAt,
    };
  },
});

async function lastLocation(ctx: Ctx, supervisionId: Id<"supervisions">) {
  return await ctx.db
    .query("supervisionLocations")
    .withIndex("by_supervision_and_recorded_at", (q) => q.eq("supervisionId", supervisionId))
    .order("desc")
    .first();
}

/** The private chat between the two, oldest first. */
export const messages = query({
  args: { supervisionId: v.id("supervisions") },
  handler: async (ctx, { supervisionId }) => {
    const userId = await requireUserId(ctx);
    const side = await sideOf(ctx, await ctx.db.get(supervisionId), userId);
    if (!side?.open) return [];
    const rows = await ctx.db
      .query("supervisionMessages")
      .withIndex("by_supervision", (q) => q.eq("supervisionId", supervisionId))
      .order("desc")
      .take(MESSAGES_SHOWN);
    return rows.reverse().map((m) => ({
      _id: m._id,
      body: m.body,
      mine: m.userId === userId,
      createdAt: m.createdAt,
    }));
  },
});

async function currentSides(ctx: Ctx, rows: Supervision[], userId: Id<"users">) {
  const sides = await Promise.all(rows.map((row) => sideOf(ctx, row, userId)));
  return sides.filter((s): s is Side => s !== null && (s.open || s.standing.state !== "ended"));
}

/** People who asked the caller to follow along, or whom they follow now. */
export const following = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows: Supervision[] = [];
    for (const state of ["active", "asked", "accepted", "ended"] as const) {
      rows.push(
        ...(await ctx.db
          .query("supervisions")
          .withIndex("by_supervisor_and_state", (q) => q.eq("supervisorId", userId).eq("state", state))
          .order("desc")
          .take(state === "ended" ? RECENT_LIMIT : LIST_LIMIT)),
      );
    }
    return await Promise.all(
      (await currentSides(ctx, rows, userId)).map(async ({ row, standing, reports }) => ({
        _id: row._id,
        name: await nameOf(ctx, row.supervisedId),
        title: await titleOf(ctx, row),
        state: standing.state,
        late: reports.some((r) => isLate(r, reports)),
        homeSafe: reports.some((r) => r.kind === "home_safe" && r.state === "made"),
      })),
    );
  },
});

/** Who is following the caller now. Every page shows it, so it is never hidden. */
export const followedBy = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows: Supervision[] = [];
    for (const state of ["active", "ended"] as const) {
      rows.push(
        ...(await ctx.db
          .query("supervisions")
          .withIndex("by_supervised_and_state", (q) => q.eq("supervisedId", userId).eq("state", state))
          .order("desc")
          .take(state === "ended" ? RECENT_LIMIT : LIST_LIMIT)),
      );
    }
    const sides = (await currentSides(ctx, rows, userId)).filter(
      // Once it is over, only as a reminder to say "home safe".
      ({ standing, reports }) =>
        standing.state === "active" ||
        !reports.some((r) => r.kind === "home_safe" && r.state === "made"),
    );
    return await Promise.all(
      sides.map(async ({ row, standing, reports }) => ({
        _id: row._id,
        name: await nameOf(ctx, row.supervisorId),
        title: await titleOf(ctx, row),
        active: standing.state === "active",
        shareLocation: standing.state === "active" && row.shareLocation,
        // Positions are refused before the plan starts.
        startsAt: (await ctx.db.get(row.notionId))?.startsAt ?? null,
        late: reports.some((r) => isLate(r, reports)),
      })),
    );
  },
});

// ---------------------------------------------------------------------------
// Asking, starting and stopping
// ---------------------------------------------------------------------------

/** The caller's side in this role, or a refusal. Never says whether it exists. */
async function requireSide(
  ctx: MutationCtx,
  supervisionId: Id<"supervisions">,
  role?: Role,
): Promise<Side & { userId: Id<"users"> }> {
  const userId = await requireUserId(ctx);
  const side = await sideOf(ctx, await ctx.db.get(supervisionId), userId);
  if (!side || (role && side.role !== role)) throw new ConvexError("That isn’t yours to change.");
  return { ...side, userId };
}

async function requireOn(ctx: MutationCtx, supervisionId: Id<"supervisions">, role?: Role) {
  const side = await requireSide(ctx, supervisionId, role);
  if (side.standing.state !== "active") throw new ConvexError("Supervision isn’t on.");
  return side;
}

/** Writes down that it is over, clears what is no longer due, and tells both. */
async function finish(
  ctx: MutationCtx,
  row: Supervision,
  reason: EndReason,
  endedAt: number,
  stoppedBy?: Role,
) {
  await ctx.db.patch(row._id, { state: "ended", endReason: reason, endedAt, shareLocation: false });
  const stillHome = reason === "plan_over" || reason === "left";
  for (const report of await reportsOf(ctx, row)) {
    if (report.state === "due" && !(stillHome && report.kind === "home_safe")) {
      await ctx.db.delete(report._id);
    }
  }

  const title = await titleOf(ctx, row);
  const supervised = await nameOf(ctx, row.supervisedId);
  const supervisor = await nameOf(ctx, row.supervisorId);
  const common = { kind: "supervision" as const, link: linkTo(row) };
  const tellSupervisor = (text: string) =>
    notify(ctx, { ...common, userId: row.supervisorId, fromUserId: row.supervisedId, text });
  const tellSupervised = (text: string) =>
    notify(ctx, { ...common, userId: row.supervisedId, fromUserId: row.supervisorId, text });

  if (stoppedBy === "supervised") {
    await tellSupervisor(
      row.state === "active"
        ? `${supervised} stopped supervision of “${title}”. You no longer get updates.`
        : `${supervised} no longer needs you to follow along on “${title}”.`,
    );
  } else if (stoppedBy === "supervisor") {
    await tellSupervised(`${supervisor} is no longer following along on “${title}”.`);
  } else if (row.state !== "active") {
    // It never started, so there is nothing to announce.
  } else if (reason === "not_friends") {
    // Names nobody and is the same for removing and blocking, so it does not say
    // who did what. Both must know that nobody is watching any more.
    for (const userId of [row.supervisorId, row.supervisedId]) {
      await notify(ctx, { ...common, userId, text: `Supervision of “${title}” has ended.` });
    }
  } else {
    await tellSupervisor(
      reason === "left"
        ? `${supervised} left “${title}”, so supervision has ended. They can still tell you they’re home safe.`
        : `“${title}” is over, so supervision of ${supervised} has ended. They can still tell you they’re home safe.`,
    );
    await tellSupervised(
      `Supervision of “${title}” has ended. Tell ${supervisor} when you’re home safe.`,
    );
  }
}

/** Checks one supervision again and again, until it is over or its state moves on. */
export const watch = internalMutation({
  args: { supervisionId: v.id("supervisions"), state: v.string() },
  returns: v.null(),
  handler: async (ctx, { supervisionId, state }): Promise<null> => {
    const row = await ctx.db.get(supervisionId);
    // Accepting or starting began a new watch, so this one is done.
    if (!row || row.state !== state) return null;
    const { state: now, reason, endedAt } = await standingOf(ctx, row);
    if (now === "ended" && reason) await finish(ctx, row, reason, endedAt ?? Date.now());
    else await keepWatching(ctx, row);
    return null;
  },
});

async function keepWatching(ctx: MutationCtx, row: Supervision) {
  const notion = await ctx.db.get(row.notionId);
  const next = Date.now() + (row.state === "active" ? WATCH_ACTIVE_MS : WATCH_WAITING_MS);
  await ctx.scheduler.runAt(
    notion ? Math.min(next, overAt(row, notion)) : next,
    internal.supervision.watch,
    { supervisionId: row._id, state: row.state },
  );
}

async function moveTo(ctx: MutationCtx, row: Supervision, patch: Partial<Supervision>) {
  await ctx.db.patch(row._id, patch);
  await keepWatching(ctx, { ...row, ...patch });
}

/** Ask a friend to follow the caller through this Notion. One friend at a time. */
export const ask = mutation({
  args: { notionId: v.id("notions"), supervisorId: v.id("users") },
  handler: async (ctx, { notionId, supervisorId }): Promise<Id<"supervisions">> => {
    const userId = await requireMember(ctx, notionId);
    const notion = await ctx.db.get(notionId);
    if (!notion || notion.state === "closed" || hasEnded(notion)) {
      throw new ConvexError("This Notion is over.");
    }
    const supervisor = await ctx.db.get(supervisorId);
    if (!supervisor || supervisor.isRobot || !(await areFriends(ctx, userId, supervisorId))) {
      throw new ConvexError("You can only ask a friend.");
    }
    const earlier = await latest(ctx, notionId, userId);
    if (earlier) {
      const { state, reason, endedAt } = await standingOf(ctx, earlier);
      if (state !== "ended" && state !== "declined") {
        throw new ConvexError("You already asked someone. Cancel that first to choose someone else.");
      }
      // Its own watch may not have got to it yet.
      if (state === "ended" && earlier.state !== "ended") {
        await finish(ctx, earlier, reason ?? "stopped", endedAt ?? Date.now());
      }
    }

    const supervisionId = await ctx.db.insert("supervisions", {
      notionId,
      supervisedId: userId,
      supervisorId,
      state: "asked",
      shareLocation: false,
      createdAt: Date.now(),
    });
    const row = (await ctx.db.get(supervisionId))!;
    await keepWatching(ctx, row);
    await notify(ctx, {
      userId: supervisorId,
      kind: "supervision",
      text: `${await nameOf(ctx, userId)} asks you to follow along on “${notion.title}”.`,
      link: linkTo(row),
      fromUserId: userId,
    });
    return supervisionId;
  },
});

/** The friend says yes or no. A yes starts nothing: only the supervised person can. */
export const answer = mutation({
  args: { supervisionId: v.id("supervisions"), yes: v.boolean() },
  handler: async (ctx, { supervisionId, yes }): Promise<null> => {
    const { row, standing, userId } = await requireSide(ctx, supervisionId, "supervisor");
    if (standing.state !== "asked") throw new ConvexError("There is nothing to answer any more.");
    if (yes) await moveTo(ctx, row, { state: "accepted" });
    else await ctx.db.patch(row._id, { state: "declined" });
    const [name, title] = [await nameOf(ctx, userId), await titleOf(ctx, row)];
    await notify(ctx, {
      userId: row.supervisedId,
      kind: "supervision",
      text: yes
        ? `${name} will follow along on “${title}”. Start supervision when you’re ready.`
        : `${name} can’t follow along on “${title}”. You can ask someone else.`,
      link: linkTo(row),
      fromUserId: userId,
    });
    return null;
  },
});

export const start = mutation({
  args: { supervisionId: v.id("supervisions") },
  handler: async (ctx, { supervisionId }): Promise<null> => {
    const { row, standing, userId } = await requireSide(ctx, supervisionId, "supervised");
    if (standing.state === "active") return null;
    if (standing.state !== "accepted") throw new ConvexError("Your friend has to say yes first.");
    await moveTo(ctx, row, { state: "active", startedAt: Date.now(), shareLocation: false });
    await notify(ctx, {
      userId: row.supervisorId,
      kind: "supervision",
      text: `${await nameOf(ctx, userId)} started supervision of “${await titleOf(ctx, row)}”. You can follow along now.`,
      link: linkTo(row),
      fromUserId: userId,
    });
    return null;
  },
});

/**
 * Ends it at once and tells the other person. Mostly for the supervised person,
 * at any stage. The supervisor can also step back, so that nobody relies on
 * someone who is not watching.
 */
export const stop = mutation({
  args: { supervisionId: v.id("supervisions") },
  handler: async (ctx, { supervisionId }): Promise<null> => {
    const { row, role, standing } = await requireSide(ctx, supervisionId);
    if (standing.state === "ended" || standing.state === "declined") return null;
    await finish(ctx, row, "stopped", Date.now(), role);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

async function checkStop(ctx: Ctx, row: Supervision, tripItemId: Id<"tripItems"> | undefined) {
  if (!tripItemId) return null;
  const stop = await ctx.db.get(tripItemId);
  if (stop?.notionId !== row.notionId) throw new ConvexError("That stop isn’t in the plan any more.");
  return stop;
}

/** Report in. After the plan is over, only "home safe", and only for a while. */
export const report = mutation({
  args: {
    supervisionId: v.id("supervisions"),
    kind: kindValidator,
    tripItemId: v.optional(v.id("tripItems")),
  },
  handler: async (ctx, { supervisionId, kind, tripItemId }): Promise<null> => {
    const side = await requireSide(ctx, supervisionId, "supervised");
    const { row, reports, userId } = side;
    const isOn = side.standing.state === "active";
    if (!isOn && !(kind === "home_safe" && side.homeSafeUntil !== null)) {
      throw new ConvexError("Supervision isn’t on, so there is nobody to report to.");
    }
    if (!isOn && reports.some((r) => r.kind === kind && r.state === "made")) return null;
    const stop = isOn && STEP[kind] === 0 ? await checkStop(ctx, row, tripItemId) : null;
    const now = Date.now();

    // Answer the report that was due: for this stop, or else the nearest fit.
    const waiting = reports
      .filter((r) => r.kind === kind && r.state !== "made")
      .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
    const match =
      waiting.find((r) => r.tripItemId === stop?._id) ??
      waiting.find((r) => !stop || r.tripItemId === undefined);
    if (match) {
      const about = stop?._id ?? match.tripItemId;
      await ctx.db.patch(match._id, { state: "made", madeAt: now, tripItemId: about });
    } else {
      if (reports.length >= MAX_REPORTS) {
        throw new ConvexError("That’s the most reports one plan can have. Use the chat instead.");
      }
      await ctx.db.insert("supervisionReports", {
        supervisionId,
        kind,
        state: "made",
        madeAt: now,
        tripItemId: stop?._id,
      });
    }
    // Heading home: nobody needs to be told that a stop on the way was skipped.
    for (const r of reports) {
      if (r.state === "due" && STEP[r.kind] < STEP[kind]) await ctx.db.delete(r._id);
    }

    const [name, notion] = [await nameOf(ctx, userId), await ctx.db.get(row.notionId)];
    const title = notion?.title ?? "a plan";
    const place = stop?.label ?? notion?.placeName;
    const text = {
      arrived: `${name} has arrived${place ? ` at ${place}` : ""}`,
      moving_on: `${name} is moving on${place ? ` from ${place}` : ""}`,
      heading_home: `${name} is heading home`,
      home_safe: `${name} is home safe`,
    }[kind];
    await notify(ctx, {
      userId: row.supervisorId,
      kind: "supervision",
      text: `${text} (“${title}”).`,
      link: linkTo(row),
      fromUserId: userId,
    });
    return null;
  },
});

/** Say when a report is due. One time per kind and stop: setting it again moves it. */
export const setDue = mutation({
  args: {
    supervisionId: v.id("supervisions"),
    kind: kindValidator,
    dueAt: v.number(),
    tripItemId: v.optional(v.id("tripItems")),
  },
  handler: async (ctx, { supervisionId, kind, dueAt, tripItemId }): Promise<null> => {
    const { row, reports } = await requireOn(ctx, supervisionId, "supervised");
    const stop = STEP[kind] === 0 ? await checkStop(ctx, row, tripItemId) : null;
    const now = Date.now();
    if (!(dueAt > now)) throw new ConvexError("Pick a time that hasn’t passed yet.");
    if (dueAt > now + MAX_REPORT_AHEAD_MS) throw new ConvexError("Pick a time in the next 30 days.");
    const notion = await ctx.db.get(row.notionId);
    if (kind !== "home_safe" && notion && dueAt >= overAt(row, notion)) {
      throw new ConvexError(
        "Supervision ends before then. Pick an earlier time, or set “home safe” instead.",
      );
    }

    const existing = reports.find(
      (r) => r.kind === kind && r.state !== "made" && r.tripItemId === stop?._id,
    );
    let reportId = existing?._id;
    if (reportId) {
      await ctx.db.patch(reportId, { state: "due", dueAt });
    } else {
      if (reports.length >= MAX_REPORTS) {
        throw new ConvexError("That’s the most reports one plan can have.");
      }
      reportId = await ctx.db.insert("supervisionReports", {
        supervisionId,
        kind,
        state: "due",
        dueAt,
        tripItemId: stop?._id,
      });
    }
    await ctx.scheduler.runAt(dueAt, internal.supervision.checkReport, { reportId, dueAt });
    return null;
  },
});

/** Takes back a time set with `setDue`. A report already late stays. */
export const clearDue = mutation({
  args: { reportId: v.id("supervisionReports") },
  handler: async (ctx, { reportId }): Promise<null> => {
    const due = await ctx.db.get(reportId);
    if (!due) return null;
    await requireSide(ctx, due.supervisionId, "supervised");
    if (due.state === "due") await ctx.db.delete(reportId);
    return null;
  },
});

/** Runs when a report is due. If it has not come, the supervisor is alerted, once. */
export const checkReport = internalMutation({
  args: { reportId: v.id("supervisionReports"), dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { reportId, dueAt }): Promise<null> => {
    const due = await ctx.db.get(reportId);
    // Made, taken back, or moved to another time, which has its own check.
    if (due?.state !== "due" || due.dueAt !== dueAt) return null;
    const row = await ctx.db.get(due.supervisionId);
    const side = row && (await sideOf(ctx, row, row.supervisedId));
    const counts =
      side?.standing.state === "active" ||
      (due.kind === "home_safe" && side?.homeSafeUntil != null);
    if (!row || !counts) {
      await ctx.db.delete(reportId);
      return null;
    }

    await ctx.db.patch(reportId, { state: "late" });
    const [name, title] = [await nameOf(ctx, row.supervisedId), await titleOf(ctx, row)];
    const what = REPORT_NAME[due.kind];
    const common = { kind: "supervision" as const, link: linkTo(row) };
    await notify(ctx, {
      ...common,
      userId: row.supervisorId,
      text: `⚠️ ${name} hasn’t reported “${what}” on time (“${title}”). Check that they’re OK.`,
      lockScreen: "A friend you’re following along with hasn’t checked in on time. Open Rally.",
      fromUserId: row.supervisedId,
    });
    await notify(ctx, {
      ...common,
      userId: row.supervisedId,
      text: `Your “${what}” report for “${title}” is late, and ${await nameOf(ctx, row.supervisorId)} has been told. Send it if you’re OK.`,
      lockScreen: "You’re late to report. If you’re OK, open Rally to say so.",
      fromUserId: row.supervisorId,
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export const sendMessage = mutation({
  args: { supervisionId: v.id("supervisions"), body: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const { row, role, userId } = await requireOn(ctx, args.supervisionId);
    const body = args.body.trim();
    if (!body) return null;
    if (body.length > MESSAGE_MAX_LENGTH) {
      throw new ConvexError(`Keep it under ${MESSAGE_MAX_LENGTH} characters.`);
    }
    await ctx.db.insert("supervisionMessages", {
      supervisionId: row._id,
      userId,
      body,
      createdAt: Date.now(),
    });

    // One unread notice per chat is enough, however many messages follow.
    const otherId = role === "supervised" ? row.supervisorId : row.supervisedId;
    const text = `${await nameOf(ctx, userId)} sent you a message about “${await titleOf(ctx, row)}”.`;
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_user_and_read", (q) => q.eq("userId", otherId).eq("read", false))
      .order("desc")
      .take(100);
    if (!unread.some((n) => n.link === linkTo(row) && n.text === text)) {
      await notify(ctx, {
        userId: otherId,
        kind: "supervision",
        text,
        link: linkTo(row),
        fromUserId: userId,
      });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// Location
// ---------------------------------------------------------------------------

export const setShareLocation = mutation({
  args: { supervisionId: v.id("supervisions"), share: v.boolean() },
  handler: async (ctx, { supervisionId, share }): Promise<null> => {
    const { row } = await requireOn(ctx, supervisionId, "supervised");
    await ctx.db.patch(row._id, { shareLocation: share });
    return null;
  },
});

/**
 * Stores where the caller is. Refused unless their supervision is on, they turned
 * sharing on, and the plan has started. The time is the server's own.
 */
export const recordLocation = mutation({
  args: {
    supervisionId: v.id("supervisions"),
    lat: v.number(),
    lng: v.number(),
    accuracyMeters: v.optional(v.number()),
  },
  handler: async (ctx, { supervisionId, lat, lng, accuracyMeters }): Promise<null> => {
    const { row } = await requireOn(ctx, supervisionId, "supervised");
    if (!row.shareLocation) throw new ConvexError("You aren’t sharing your location.");
    const now = Date.now();
    const notion = await ctx.db.get(row.notionId);
    if (!notion || (notion.startsAt ?? 0) > now) {
      throw new ConvexError("Your location is only shared once the plan has started.");
    }
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
      throw new ConvexError("That isn’t a place on Earth.");
    }
    const last = await lastLocation(ctx, supervisionId);
    if (last && now - last.recordedAt < LOCATION_MIN_GAP_MS) return null;
    await ctx.db.insert("supervisionLocations", {
      supervisionId,
      lat,
      lng,
      accuracyMeters:
        accuracyMeters !== undefined && accuracyMeters >= 0 ? accuracyMeters : undefined,
      recordedAt: now,
    });
    return null;
  },
});

/** Run daily by convex/crons.ts. Carries on in a new run while there is more. */
export const deleteOldLocations = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const old = await ctx.db
      .query("supervisionLocations")
      .withIndex("by_recorded_at", (q) => q.lt("recordedAt", Date.now() - LOCATION_KEPT_MS))
      .take(LOCATION_DELETE_BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === LOCATION_DELETE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.supervision.deleteOldLocations, {});
    }
    return null;
  },
});
