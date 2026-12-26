import { describe, expect, test } from "vitest";
import { answerTime, localDate, momentOf } from "../lib/when";

const HOUR = 60 * 60_000;
const ZONE = "America/Vancouver";
/** A time in Vancouver, whatever its clocks are doing: they no longer go back in winter. */
function at(day: number, time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return momentOf({ year: 2026, month: 12, day, hour, minute }, ZONE);
}
function read(ms: number): string {
  const { day, hour, minute } = localDate(ms, ZONE);
  return `${day} ${hour}:${String(minute).padStart(2, "0")}`;
}

describe("when a robot's invite has to be answered", () => {
  test.each([
    // The one that was found: half of the time left was 3:47 in the morning.
    ["an afternoon plan, asked the evening before", at(25, "17:34"), at(26, "14:00"), "26 10:00"],
    ["a plan days away, asked in the afternoon", at(21, "16:00"), at(26, "14:00"), "22 10:00"],
    ["a plan too early for the morning", at(25, "17:00"), at(26, "10:00"), "25 21:00"],
    ["a daytime plan, still half of the time left", at(26, "11:00"), at(26, "17:00"), "26 14:00"],
    ["a plan for that same night", at(25, "21:30"), at(25, "23:30"), "25 22:30"],
    ["an early plan asked late, with no better time", at(25, "22:30"), at(26, "09:30"), "26 4:00"],
  ])("%s", (_, now, startsAt, expected) => {
    expect(read(answerTime(startsAt, now, ZONE))).toBe(expected);
  });

  test("always leaves time to answer, and comes before the plan", () => {
    // The second is a night when the clocks change.
    for (const [zone, day] of [
      [ZONE, Date.parse("2026-12-25T20:00:00Z")],
      ["America/Toronto", Date.parse("2026-10-31T16:00:00Z")],
    ] as const) {
      for (let now = day; now < day + 24 * HOUR; now += 2 * HOUR) {
        for (let startsAt = now + HOUR / 2; startsAt < now + 60 * HOUR; startsAt += 1.75 * HOUR) {
          const answerBy = answerTime(startsAt, now, zone);
          expect(answerBy).toBeGreaterThanOrEqual(now + HOUR / 4);
          expect(answerBy).toBeLessThanOrEqual(startsAt - HOUR / 6);
        }
      }
    }
  });
});
