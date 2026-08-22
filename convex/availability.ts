import { MutationCtx, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { requireMember } from "./identity";
import {
  MAX_POLL_DATES,
  MAX_SLOTS_PER_DAY,
  SLOT_MINUTE_CHOICES,
  formatDateKey,
  formatSlotRange,
  isValidDateKey,
  slotCountFor,
} from "../lib/availability";

// The LettuceMeet layer of scheduling: instead of proposing one concrete time
// (`convex/schedule.ts`), the group paints a day x time grid and reads the
// overlap. Finalizing a poll mirrors the winning cell back into that simpler
// layer as a `scheduleSlots` row, so both views agree on the chosen time.

const dayAvailabilityValidator = v.object({
  date: v.string(),
  slots: v.array(v.number()),
});

function normalizeDates(dates: string[]): string[] {
  const unique = Array.from(new Set(dates.map((d) => d.trim()))).filter((d) => d.length > 0);
  for (const d of unique) {
    if (!isValidDateKey(d)) throw new Error(`"${d}" is not a YYYY-MM-DD date`);
  }
  if (unique.length === 0) throw new Error("Pick at least one date");
  if (unique.length > MAX_POLL_DATES) {
    throw new Error(`A poll can span at most ${MAX_POLL_DATES} days`);
  }
  return unique.sort();
}

function validateWindow(startMinute: number, endMinute: number, slotMinutes: number) {
  if (!SLOT_MINUTE_CHOICES.includes(slotMinutes as (typeof SLOT_MINUTE_CHOICES)[number])) {
    throw new Error(`Slot size must be one of ${SLOT_MINUTE_CHOICES.join(", ")} minutes`);
  }
  if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)) {
    throw new Error("Window bounds must be whole minutes");
  }
  if (startMinute < 0 || endMinute > 1440 || startMinute >= endMinute) {
    throw new Error("The day window must start before it ends, within one day");
  }
  if ((endMinute - startMinute) % slotMinutes !== 0) {
    throw new Error("The day window must divide evenly into slots");
  }
  const count = (endMinute - startMinute) / slotMinutes;
  if (count > MAX_SLOTS_PER_DAY) {
    throw new Error(`That window has ${count} slots per day; the max is ${MAX_SLOTS_PER_DAY}`);
  }
}

/** Dedupe, sort, and reject slot indexes outside the poll's grid. */
function normalizeSlots(slots: number[], slotCount: number): number[] {
  const cleaned = Array.from(new Set(slots));
  for (const s of cleaned) {
    if (!Number.isInteger(s) || s < 0 || s >= slotCount) {
      throw new Error(`Slot ${s} is outside this poll's grid`);
    }
  }
  return cleaned.sort((a, b) => a - b);
}

export const createPoll = mutation({
  args: {
    notionId: v.id("notions"),
    title: v.string(),
    dates: v.array(v.string()),
    startMinute: v.number(),
    endMinute: v.number(),
    slotMinutes: v.number(),
    timeZone: v.string(),
  },
  handler: async (ctx, args) => {
    const createdBy = await requireMember(ctx, args.notionId);
    const title = args.title.trim() || "When can everyone make it?";
    const dates = normalizeDates(args.dates);
    validateWindow(args.startMinute, args.endMinute, args.slotMinutes);

    return await ctx.db.insert("availabilityPolls", {
      notionId: args.notionId,
      title,
      dates,
      startMinute: args.startMinute,
      endMinute: args.endMinute,
      slotMinutes: args.slotMinutes,
      timeZone: args.timeZone,
      createdBy,
      createdAt: Date.now(),
    });
  },
});

export const listForNotion = query({
  args: { notionId: v.id("notions") },
  handler: async (ctx, { notionId }) => {
    await requireMember(ctx, notionId);
    const polls = await ctx.db
      .query("availabilityPolls")
      .withIndex("by_notion", (q) => q.eq("notionId", notionId))
      .collect();

    return polls.sort((a, b) => b.createdAt - a.createdAt);
  },
});

/**
 * Everything the grid needs: the poll's shape, one row per respondent-day, and
 * the server's pick of the best overlapping stretches. Per-cell counts are
 * derived on the client from `entries`, which it needs anyway to name who is
 * free when you hover a cell.
 */
export const pollResults = query({
  args: { pollId: v.id("availabilityPolls") },
  handler: async (ctx, { pollId }) => {
    const poll = await ctx.db.get(pollId);
    if (!poll) return null;
    await requireMember(ctx, poll.notionId);

    const rows = await ctx.db
      .query("availabilityEntries")
      .withIndex("by_poll", (q) => q.eq("pollId", pollId))
      .collect();

    const userIds = Array.from(new Set(rows.map((r) => r.userId)));
    const users = await Promise.all(userIds.map((id) => ctx.db.get(id)));
    const nameById = new Map<Id<"users">, string>();
    users.forEach((u, i) => nameById.set(userIds[i], u?.name ?? "someone"));

    const entries = rows
      .filter((r) => r.slots.length > 0)
      .map((r) => ({
        userId: r.userId,
        name: nameById.get(r.userId) ?? "someone",
        date: r.date,
        slots: r.slots,
      }));

    const respondents = userIds
      .map((id) => ({
        userId: id,
        name: nameById.get(id) ?? "someone",
        slotTotal: rows
          .filter((r) => r.userId === id)
          .reduce((sum, r) => sum + r.slots.length, 0),
      }))
      .filter((r) => r.slotTotal > 0)
      .sort((a, b) => b.slotTotal - a.slotTotal);

    return {
      poll,
      slotCount: slotCountFor(poll),
      respondents,
      entries,
      best: bestStretches(poll, entries),
    };
  },
});

/**
 * Replace this user's painted cells for the given days. A day sent with an
 * empty `slots` array clears it; days not sent are left alone, so the grid can
 * flush just the columns a drag touched.
 */
export const setAvailability = mutation({
  args: {
    pollId: v.id("availabilityPolls"),
    days: v.array(dayAvailabilityValidator),
  },
  handler: async (ctx, { pollId, days }) => {
    const poll = await ctx.db.get(pollId);
    if (!poll) throw new Error("Poll not found");
    // Always the caller's own row: painting used to accept any userId, so one
    // member could rewrite another's availability.
    const userId = await requireMember(ctx, poll.notionId);
    const slotCount = slotCountFor(poll);
    const now = Date.now();

    for (const day of days) {
      if (!poll.dates.includes(day.date)) {
        throw new Error(`${day.date} is not one of this poll's dates`);
      }
      const slots = normalizeSlots(day.slots, slotCount);

      const existing = await ctx.db
        .query("availabilityEntries")
        .withIndex("by_poll_and_user_and_date", (q) =>
          q.eq("pollId", pollId).eq("userId", userId).eq("date", day.date),
        )
        .unique();

      if (slots.length === 0) {
        if (existing) await ctx.db.delete(existing._id);
        continue;
      }
      if (existing) {
        await ctx.db.patch(existing._id, { slots, updatedAt: now });
      } else {
        await ctx.db.insert("availabilityEntries", {
          pollId,
          userId,
          date: day.date,
          slots,
          updatedAt: now,
        });
      }
    }

    return null;
  },
});

export const clearMyAvailability = mutation({
  args: { pollId: v.id("availabilityPolls") },
  handler: async (ctx, { pollId }) => {
    const poll = await ctx.db.get(pollId);
    if (!poll) return null;
    const userId = await requireMember(ctx, poll.notionId);
    const mine = await ctx.db
      .query("availabilityEntries")
      .withIndex("by_poll_and_user", (q) => q.eq("pollId", pollId).eq("userId", userId))
      .collect();
    for (const row of mine) await ctx.db.delete(row._id);
    return null;
  },
});

/**
 * Lock a cell as the answer. `startTime` comes from the client because only it
 * knows the participants' clock; the server owns the label and the mirrored
 * `scheduleSlots` row so the two scheduling layers cannot drift.
 */
export const finalizeSlot = mutation({
  args: {
    pollId: v.id("availabilityPolls"),
    date: v.string(),
    slotIndex: v.number(),
    startTime: v.number(),
  },
  handler: async (ctx, { pollId, date, slotIndex, startTime }) => {
    const poll = await ctx.db.get(pollId);
    if (!poll) throw new Error("Poll not found");
    const userId = await requireMember(ctx, poll.notionId);
    if (poll.createdBy !== userId) throw new Error("Only the poll's creator can lock a time");
    if (!poll.dates.includes(date)) throw new Error("That date isn't in this poll");
    const slotCount = slotCountFor(poll);
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slotCount) {
      throw new Error("That time isn't in this poll");
    }

    const label = `${poll.title} · ${formatDateKey(date)} ${formatSlotRange(poll, slotIndex)}`;

    // Reuse the mirrored row if this poll was already finalized, so re-locking
    // moves the one slot instead of littering the quick-pick list.
    let slotId = poll.finalizedSlotId ?? null;
    if (slotId && (await ctx.db.get(slotId))) {
      await ctx.db.patch(slotId, { label, startTime });
    } else {
      slotId = await ctx.db.insert("scheduleSlots", {
        notionId: poll.notionId,
        label,
        startTime,
        proposedBy: userId,
        createdAt: Date.now(),
      });
    }

    await ctx.db.patch(pollId, {
      finalizedDate: date,
      finalizedSlotIndex: slotIndex,
      finalizedSlotId: slotId,
    });

    return slotId;
  },
});

export const unfinalizePoll = mutation({
  args: { pollId: v.id("availabilityPolls") },
  handler: async (ctx, { pollId }) => {
    const poll = await ctx.db.get(pollId);
    if (!poll) throw new Error("Poll not found");
    const userId = await requireMember(ctx, poll.notionId);
    if (poll.createdBy !== userId) throw new Error("Only the poll's creator can unlock a time");

    await dropMirroredSlot(ctx, poll.finalizedSlotId);

    await ctx.db.patch(pollId, {
      finalizedDate: undefined,
      finalizedSlotIndex: undefined,
      finalizedSlotId: undefined,
    });
    return null;
  },
});

export const deletePoll = mutation({
  args: { pollId: v.id("availabilityPolls") },
  handler: async (ctx, { pollId }) => {
    const poll = await ctx.db.get(pollId);
    if (!poll) return null;
    const userId = await requireMember(ctx, poll.notionId);
    if (poll.createdBy !== userId) throw new Error("Only the poll's creator can delete it");

    const rows = await ctx.db
      .query("availabilityEntries")
      .withIndex("by_poll", (q) => q.eq("pollId", pollId))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);

    // Otherwise the locked time outlives the poll it came from, stranded in
    // the quick-pick list with no way back to the grid that produced it.
    await dropMirroredSlot(ctx, poll.finalizedSlotId);

    await ctx.db.delete(pollId);
    return null;
  },
});

/** Remove a poll's mirrored `scheduleSlots` row and any picks hanging off it. */
async function dropMirroredSlot(ctx: MutationCtx, slotId: Id<"scheduleSlots"> | undefined) {
  if (!slotId) return;
  const slot = await ctx.db.get(slotId);
  if (!slot) return;

  const picks = await ctx.db
    .query("schedulePicks")
    .withIndex("by_slot", (q) => q.eq("slotId", slot._id))
    .collect();
  for (const pick of picks) await ctx.db.delete(pick._id);
  await ctx.db.delete(slot._id);
}

/**
 * The three longest stretches of contiguous cells at the highest headcount the
 * poll achieves — LettuceMeet's "best times" line.
 */
function bestStretches(
  poll: Doc<"availabilityPolls">,
  entries: Array<{ date: string; slots: number[] }>,
) {
  const slotCount = slotCountFor(poll);
  const countsByDate = new Map<string, number[]>();
  for (const date of poll.dates) countsByDate.set(date, new Array(slotCount).fill(0));

  for (const entry of entries) {
    const counts = countsByDate.get(entry.date);
    if (!counts) continue;
    for (const slot of entry.slots) {
      if (slot >= 0 && slot < slotCount) counts[slot] += 1;
    }
  }

  let peak = 0;
  for (const counts of countsByDate.values()) peak = Math.max(peak, ...counts);
  if (peak === 0) return [];

  const stretches: Array<{ date: string; startSlot: number; endSlot: number; count: number }> = [];
  for (const date of poll.dates) {
    const counts = countsByDate.get(date)!;
    let runStart: number | null = null;
    for (let i = 0; i <= slotCount; i++) {
      const atPeak = i < slotCount && counts[i] === peak;
      if (atPeak && runStart === null) runStart = i;
      if (!atPeak && runStart !== null) {
        stretches.push({ date, startSlot: runStart, endSlot: i - 1, count: peak });
        runStart = null;
      }
    }
  }

  return stretches
    .sort((a, b) => b.endSlot - b.startSlot - (a.endSlot - a.startSlot))
    .slice(0, 3);
}
