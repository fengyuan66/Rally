import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { MutationCtx } from "./_generated/server";

// How often someone may guess a Notion's join password. There are two doors with a
// password (by name, and by invite link), and both count here, so changing doors does
// not help. Only wrong tries count.
//
// An error undoes everything its mutation wrote, the count too. So a wrong password
// is an answer (`refused`), never a throw.

const wrongTries = new RateLimiter(components.rateLimiter, {
  // The same as for signing in: ten, then one more every six minutes.
  joinPasswordByPerson: { kind: "token bucket", rate: 10, period: HOUR },
  // For someone with many accounts. Higher, so that one person cannot easily use it
  // up and keep the real guests out.
  joinPasswordByName: { kind: "token bucket", rate: 10, period: HOUR, capacity: 30 },
});

/**
 * Runs one try at the password of whatever goes by this name. `check` returns what the
 * password opens, or null if it is wrong. Names nobody uses are counted as well, or
 * being told to wait would give away that a Notion exists.
 */
export async function tryPassword<Opened>(
  ctx: MutationCtx,
  { userId, joinKey, wrong }: { userId: Id<"users">; joinKey: string; wrong: string },
  check: () => Opened | null,
): Promise<{ opened: Opened } | { refused: string }> {
  const person = { key: userId };
  const name = { key: `name:${joinKey}` };
  const waits = [
    await wrongTries.check(ctx, "joinPasswordByPerson", person),
    await wrongTries.check(ctx, "joinPasswordByName", name),
  ].map(({ ok, retryAfter }) => (ok ? 0 : (retryAfter ?? MINUTE)));
  const wait = Math.max(...waits);
  // Not even looked at, so a right guess cannot be told from a wrong one.
  if (wait > 0) return { refused: `Too many wrong tries. You can try again in ${inMinutes(wait)}.` };

  const opened = check();
  if (opened !== null) return { opened };
  await wrongTries.limit(ctx, "joinPasswordByPerson", person);
  await wrongTries.limit(ctx, "joinPasswordByName", name);
  return { refused: wrong };
}

function inMinutes(ms: number): string {
  const minutes = Math.ceil(ms / MINUTE);
  return minutes <= 1 ? "a minute" : `${minutes} minutes`;
}
