import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { makeNotion, namesIn, Person, person, setup, T } from "./test.setup";

const MINUTE = 60_000;
const NAME = "Dumpling run";
const WRONG = { status: "refused", message: "No open Notion matches that name and password" };

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2026-06-20T19:00:00Z"), toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());
/** And a second more, for the rounding in the limiter. */
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE + 1_000);

async function plan(t = setup()) {
  const notionId = await makeNotion(await person(t, "Owner"), { title: NAME, joinPassword: "steamed" });
  const code = await t.run(async (ctx) => (await ctx.db.get(notionId))!.inviteCode!);
  return { t, notionId, code };
}
const byName = (who: Person, password: string, name = NAME) =>
  who.mutation(api.notions.joinByName, { name, password });
const byLink = (who: Person, code: string, password?: string) =>
  who.mutation(api.notions.joinByInvite, { code, password });

/** Quickest before the plan exists: checking a password is slow on purpose. */
async function guessWrong(who: Person, times: number, name = NAME) {
  for (let i = 0; i < times; i++) expect(await byName(who, `guess ${i}`, name)).toEqual(WRONG);
}
const isIn = async (t: T, notionId: Id<"notions">, who: Person) =>
  (await namesIn(t, notionId)).includes(who.name);

describe("guessing a join password", () => {
  test("ten wrong tries, then not even the right one works until six minutes later", async () => {
    const t = setup();
    const eve = await person(t, "Eve");
    await guessWrong(eve, 8);
    const { notionId } = await plan(t);
    await guessWrong(eve, 2);
    const told = { status: "refused", message: "Too many wrong tries. You can try again in 6 minutes." };
    expect(await byName(eve, "steamed")).toEqual(told);
    expect(await byName(eve, "guess")).toEqual(told);
    expect(await isIn(t, notionId, eve)).toBe(false);

    later(6);
    expect(await byName(eve, "steamed")).toEqual({ status: "joined", notionId });
    expect(await isIn(t, notionId, eve)).toBe(true);
  });

  test("the invite link is not a second set of tries", async () => {
    const { t, code } = await plan();
    const eve = await person(t, "Eve");
    await guessWrong(eve, 5);
    for (let i = 0; i < 5; i++) {
      expect(await byLink(eve, code, `guess ${i}`)).toMatchObject({ message: "Wrong password for this Notion" });
    }
    for (const outcome of [await byLink(eve, code, "steamed"), await byName(eve, "steamed")]) {
      expect(outcome).toMatchObject({ status: "refused", message: expect.stringContaining("Too many") });
    }
  });

  test("many accounts do not get round it, and nobody else is held up for long", async () => {
    const t = setup();
    for (const name of ["Eve", "Eva", "Evan"]) await guessWrong(await person(t, name), 10);
    const { notionId, code } = await plan(t);
    const guest = await person(t, "Guest");
    // Written another way, it is still the same name.
    for (const outcome of [await byName(guest, "steamed", " DUMPLING  run! "), await byLink(guest, code, "steamed")]) {
      expect(outcome).toMatchObject({ status: "refused", message: expect.stringContaining("Too many") });
    }
    later(6);
    expect(await byLink(guest, code, "steamed")).toEqual({ status: "joined", notionId });
  });

  test("a name nobody uses answers in exactly the same way", async () => {
    const t = setup();
    for (const name of ["Eve", "Eva", "Evan"]) await guessWrong(await person(t, name), 10, "No such plan");
    expect(await byName(await person(t, "Guest"), "guess", "No such plan")).toMatchObject({
      message: expect.stringContaining("Too many"),
    });
  });

  test("other plans, other people and right passwords are not affected", async () => {
    const t = setup();
    const [eve, ana] = [await person(t, "Eve"), await person(t, "Ana")];
    await guessWrong(eve, 10);
    const { notionId, code } = await plan(t);
    // Being asked for the password is not a try, and going back into a room needs none.
    for (let i = 0; i < 12; i++) expect((await byLink(ana, code)).status).toBe("refused");
    for (let i = 0; i < 12; i++) expect((await byName(ana, "steamed")).status).toBe("joined");
    expect(await byLink(ana, code)).toEqual({ status: "joined", notionId });

    // Eve can still go where no password is needed.
    const open = await makeNotion(ana, { title: "Open house" });
    const openCode = await t.run(async (ctx) => (await ctx.db.get(open))!.inviteCode!);
    expect(await byLink(eve, openCode)).toEqual({ status: "joined", notionId: open });
  });
});
