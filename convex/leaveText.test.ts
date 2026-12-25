import { expect, test } from "vitest";
import { leaveText } from "../lib/notionJoin";

const NOW = Date.parse("2026-06-27T02:00:00Z");
const MINUTE = 60_000;
const plan = (minutesAhead?: number, options = {}) => ({
  state: "open",
  // As stored when the plan was made. It must not be shown once it is out of date.
  leaveInMinutes: 999,
  walkMinutes: 10,
  startsAt: minutesAhead === undefined ? undefined : NOW + minutesAhead * MINUTE,
  ...options,
});

test("when to leave counts down to the start, and says nothing odd around it", () => {
  expect(leaveText(plan(60), NOW)).toBe("leave in 50 min");
  expect(leaveText(plan(60), NOW + 30 * MINUTE)).toBe("leave in 20 min");
  expect(leaveText(plan(5), NOW)).toBe("leave now");
  expect(leaveText(plan(-5), NOW)).toBe("already started");
  expect(leaveText(plan(1_941), NOW)).toMatch(/^starts .*Jun/);
  expect(leaveText(plan(undefined, { leaveInMinutes: 0 }), NOW)).toBe("no time set yet");
  expect(leaveText(plan(60, { state: "closed" }), NOW)).toBeNull();
});
