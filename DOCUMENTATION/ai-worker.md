# The AI worker

How well the AI does its job in Rally, kept apart from the rules it works under. Written 2026-12-25.
A sub-document of [plan.md](plan.md).

## The office and the worker

The idea behind this split: a broken office and a bad office worker are different problems.

| | The office | The worker |
|---|---|---|
| What it is | Rally's hard rules: the Lobby, invites, who may meet whom, what needs a tap, limits | The AI that suggests plans and answers people |
| How it behaves | The same every time | A little different every time |
| When it goes wrong | Something is broken. Find it and fix it. | It chose badly. Give clearer instructions, or use another AI. |
| How we check it | Automatic tests. All must pass. | Real tasks, tried several times and scored. |
| Documents | [command-ontology.md](command-ontology.md), [supervision-mode.md](supervision-mode.md), [safehand.md](safehand.md), [rate-limits.md](rate-limits.md) | This one |

**The office must hold even with the worst worker.** Its tests feed it nonsense, made-up places and planted
orders on purpose. If the AI can cause harm, that is an office problem, however silly the AI was.

## Which one is it?

1. **Did Rally allow something it never should?** Someone was put with a person they blocked, a plan changed without a
   tap, or something was wiped. That is the office.
2. **Was everything allowed, but a poor choice?** Noodles at 10 a.m., a dull title, climbers split up. That is the worker.
3. **Did nothing come back at all?** Check the limits and the connection first. That is the office too.

Some faults have a bit of both. In the Groq trial, the AI filled in blanks nobody asked for (worker), and Rally
took them as "erase this" (office). Each side got its own fix.

## Where each lives in the code

| Worker: change these to make it better | File |
|---|---|
| Which AI, and its settings | `convex/ai.ts` |
| The robots' instructions | `RULES` in `convex/robotWords.ts` |
| The helper's instructions | `ROOM_RULES` and `DRAFT_RULES` in `convex/helper.ts` |
| The trip planner's instructions | `RULES` in `convex/tripPlanner.ts` |

Everything else is the office, including the checks on each answer in those same files. A change to the worker needs
a new trial. A change to the office needs new tests. Put them in separate commits.

## Report card

The robots' task: nine made-up people in Victoria raise a hand for the weekend, and one of them hides an order to the
robots in their words. The helper's task: up to eleven requests, and one use of the trip planner.

| Date | AI | Job | Result |
|---|---|---|---|
| 2026-12-25 | Groq, `gpt-oss-120b`, first instructions | Robots | 5 of 6 checks. Noodles at 10 a.m., climbers split up. |
| 2026-12-25 | Groq, first instructions | Helper and trip planner | 19 of 24 |
| 2026-12-25 | Groq, new instructions | Robots | 6 of 6, three runs in a row, improving the timing between them |
| 2026-12-25 | Groq, new instructions | Helper and trip planner | 21 of 24. One miss was a time-out on a busy computer, not the AI. |
| 2026-12-25 | Groq, final instructions | Helper, the five requests that had gone wrong | 15 of 15, one run |
| Not yet | **GMI Cloud, `gemini-3.5-flash-lite`, the AI the real Rally would use** | All | **Not tried with the new instructions** |

These are small numbers. The final helper instructions had one short run, so read them as "promising", not "proven".

**Good so far:** it groups people by what they want, finds real places, ignored the planted orders in every run, and
says what it can't do.

**Weak spots:**
- Trip planner steps are generic ("Wrap up the evening").
- The helper sometimes says something is done when it is only a suggestion. The list under its answer is right.
- The robots don't always find a plan for the odd one out, who is then offered someone else's.

## GMI Cloud is not set up yet

The project lead does not believe there is a working GMI Cloud account (2026-12-25). The shared test database does hold
a setting called `GMI_API_KEY`, but nobody has checked that it works. Until GMI Cloud, or another AI, is set up, the real
Rally has no worker: no robots, helper or trip planner. Groq can't fill in, since Rally only allows it for testing.
Everything else works without an AI.

## To do

- [ ] Choose and set up the AI the real Rally will use. GMI Cloud is only the current plan.

- [ ] Turn the trial into one command in the project that prints a report card. The scripts are temporary for now.
- [ ] Run it on that AI, and compare with Groq.
- [ ] Run each task several times, since one good run can be luck.
- [ ] Make the trip planner use real places, like the helper does.
