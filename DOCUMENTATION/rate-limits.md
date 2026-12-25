# Rate limits

Written 2026-12-25. Every limit on how often something can happen in Rally, in one place. A sub-document
of [plan.md](plan.md).

There are two kinds:

- **Our limits** are rules we wrote. We can change them in the file named beside each one.
- **Their limits** are set by the companies Rally uses. We can only stay under them or pay for more.

When you change a limit in the code, change it here too.

## At a glance

| What could run out first | Limit | What people would notice |
|---|---|---|
| Groq, on the test database | 100 AI calls a day, for everyone together | Robots go quiet. The helper says it isn't available. Everything else works. |
| Walking routes | 2,000 a day, 40 a minute, for everyone together | No walking route on new plans. |
| Map tiles | 5,000 map visits or 100,000 requests a month | The map stops until next month. |
| The helper, per person | 40 AI calls an hour, 150 a day | "You've asked the helper a lot." |

## 1. The AI

### Which AI answers

Every AI call goes through one file, [`convex/ai.ts`](../convex/ai.ts). It uses the first of these that is
set up:

| Order | AI | Used for | Where it can run | Turned on with |
|---|---|---|---|---|
| 1 | Pretend AI | Free automatic tests with made-up answers | Test databases only | `PRETEND_AI_URL`, and `node scripts/pretend-ai.mjs` |
| 2 | Groq (`openai/gpt-oss-120b`) | Trying the real thing | Test databases only | `GROQ_API_KEY` |
| 3 | GMI Cloud (`google/gemini-3.5-flash-lite`) | The real Rally | Anywhere | `GMI_API_KEY` |

"Test database" means its `SITE_URL` setting points at your own computer (`localhost`). The real Rally has a
real web address, so it can't use Groq or the pretend AI, even if a key ends up there by mistake.

### Our limits: lobby robots

In [`convex/robots.ts`](../convex/robots.ts), except the calls an hour and a day, which are in `convex/ai.ts`.

| Limit | GMI Cloud and pretend | Groq |
|---|---|---|
| AI calls an hour, for all of Rally | 60 | 20 |
| AI calls a day (the last 24 hours), for all of Rally | 500 | 50 |

| Limit | Value |
|---|---|
| Robots check for raised hands | Every minute. Checking is free and doesn't use the AI. |
| The same area is looked at again | After 3 minutes at the soonest, and only if something changed |
| AI calls in one look | 2 at most: one for everyone, one for whoever is left over |
| After the AI fails | The area rests 15 minutes |
| Areas started in one minute | 10 |
| People in one look | 60 |
| Places and start times offered to the AI | About 45 places and 18 times |
| Plans in one answer | 10 |
| People in one plan | 12 |
| Robot invites waiting for one person | 1. No new one until they answer. |
| After a "no thanks" | Not that place for 7 days, nor that kind of outing for 24 hours |
| If the AI is busy | Waits up to 65 seconds and asks once more |

### Our limits: the helper and the trip planner

In [`convex/helper.ts`](../convex/helper.ts). The trip planner's "generate" button shares the same count.

| Limit | Value |
|---|---|
| AI calls for one person | 40 an hour, 150 a day |
| AI calls for one question | Up to 3 (it may look things up twice before answering) |
| Things it can do in one answer | 12 |
| People it can invite at once | 20, and only after you tap yes |
| Messages it remembers | The last 10, up to 600 characters each |
| If the AI is busy | Waits up to 10 seconds and asks once more, then says it isn't available |

### Their limits

| | Groq, free plan | GMI Cloud, first tier |
|---|---|---|
| Calls a minute | 10 | None published |
| Calls a day | 100 | None published |
| Words in and out a minute | 8,000 tokens | 1,000,000 tokens |
| Words in and out a day | 200,000 tokens | None published |
| Counted for | The whole Groq account, not each key | The whole GMI account |
| When you go over | Error 429, and it says how long to wait | Not on their limits page |

A token is about three quarters of a word. Both companies can change these numbers, and your own Groq
limits are on its [limits page](https://console.groq.com/settings/limits). The Groq numbers are from its public
table. Our trial on 2026-12-25 confirmed the 100 calls a day: Groq counts down from 100 in every answer.

What this means for us:

- **8,000 tokens a minute is the tight one.** One look by a robot used to be too big for Groq in crowded areas.
  It now sends about 45 places instead of 68, and leaves out details the server checks anyway. This makes it
  cheaper on GMI Cloud too.
- **One robot look and a few helper questions in the same minute can go over.** That is why each waits and tries
  once more.
- **100 calls a day is about 25 to 50 helper questions**, once the robots have used their 50. Good for trying
  things, not for a group of testers.

What one call really used in the trial on 2026-12-25 (54 calls with made-up people in Victoria):

| Call | Tokens read | Tokens written | Usual wait |
|---|---|---|---|
| A robot's look at 14 raised hands | 2,800 to 3,700 | 440 to 810 | 1 to 2 seconds. 27 when Groq made it wait. |
| A question to the helper | 1,000 to 1,800 | 40 to 270 | Under 1 second. 5 to 10 when Groq made it wait. |
| The trip planner | About 450 | About 200 | Under 1 second |

A helper question took one call, or two when it had to look up a place or people. Asking every 9 seconds, right
after a robot's look, was too fast once: the helper said it wasn't available. Every 12 to 16 seconds was fine.

### How Groq differs from GMI Cloud

- Its model thinks before it answers, and the thinking uses up the space for the answer. Rally gives it 1,000 extra
  tokens and asks for short thinking.
- It checks that an answer is in the right form and refuses it if not. Rally then asks once more.
- It says it doesn't keep what you send, except for up to 30 days to fix faults or look into abuse. You can turn that
  off in its [data settings](https://console.groq.com/settings/data-controls). Its page doesn't say whether it trains
  on what you send.
- It fills in blanks for things you didn't mention, and names places before looking them up. So the helper ignores
  blanks, and sends the AI back to look a place up first. Both help with any AI.
- Groq retires models often. If it stops working, check its
  [list of retired models](https://console.groq.com/docs/deprecations) first.

## 2. Other companies

| Company | For | Limit on the free plan | When you go over | How Rally stays under |
|---|---|---|---|---|
| openrouteservice | Walking routes | 2,000 a day, 40 a minute | It refuses until the limit resets | The same route is kept for 7 days ([`convex/walking.ts`](../convex/walking.ts)) |
| MapTiler | The map | 5,000 map visits and 100,000 requests a month | The map pauses until next month | Nothing yet |
| Convex | The database and server | 1,000,000 calls a month | It emails first. If it goes on, Rally can stop working. | Nothing special |

MapTiler describes its free plan as for testing and personal or non-commercial use. Check that before Rally makes
money.

## 3. Messages and alerts

| Limit | Value | File |
|---|---|---|
| The Lobby robot asks the same friend for the same person | Once every 12 hours | `convex/lobbyRobot.ts` |
| Friends it asks at once | 10 | `convex/lobbyRobot.ts` |
| Invites sent at once | 100 from a plan, 50 from the Lobby | `convex/invites.ts`, `convex/lobby.ts` |
| "Let a friend know" | A second tap within a minute counts as the same tap | `convex/letKnow.ts` |
| Tries for one phone alert | At once, then after about 20 seconds, 1 minute and 5 minutes | `convex/push.ts` |
| Devices that get your alerts | 10 | `convex/push.ts` |

## 4. Supervision and Safehand

| Limit | Value | File |
|---|---|---|
| Your position is sent | Every 30 seconds. Rally ignores one sooner than 10 seconds after the last. | `components/SupervisionBar.tsx`, `convex/supervision.ts` |
| Positions are kept | 60 days | `convex/supervision.ts` |
| Reports in one supervision | 200 | `convex/supervision.ts` |
| Safehands you can have | 20 | `convex/safehand.ts` |
| Safehand test message | Once every 30 seconds | `convex/safehand.ts` |
| Time to answer "Are you okay?" | 5 minutes | `lib/safehand.ts` |
| Safehand timer | 1 minute to 14 days | `lib/safehand.ts` |

## 5. Signing in

| Limit | Value |
|---|---|
| Wrong passwords for one account | 10, then one more try every 6 minutes. This comes with our sign-in package. |

**A plan's join password**, in [`convex/joinGuesses.ts`](../convex/joinGuesses.ts). Joining by name and by invite link share
one count, and only wrong tries count.

| Limit | Value |
|---|---|
| Wrong tries by one person | 10, then one more every 6 minutes |
| Wrong tries at one plan name, by everyone together | 30, then one more every 6 minutes |

While someone has to wait, the right password is refused too, so they can't tell it was right. The catch: a few
people working together could keep a plan's password door shut for a while. Someone the owner invites directly
doesn't need the password.

## 6. No limit yet

Fine while only friends use Rally. Each needs a limit before strangers do.

| What | What could go wrong |
|---|---|
| Walking routes for one person | One person could use up the day's 2,000 for everyone. |
| New accounts | Someone could make many, and each gets its own helper allowance. |
| Chat messages, friend requests and new plans | Someone could flood other people. |
| The helper, for all of Rally together | Only each person is limited, so the total cost grows with every new person. |

## 7. Where the numbers come from

Ours are from the code on 2026-12-25. Theirs were checked the same day:
[Groq](https://console.groq.com/docs/rate-limits),
[GMI Cloud](https://docs.gmicloud.ai/inference-engine/api-reference/rate-limit),
[openrouteservice](https://openrouteservice.org/plans/),
[MapTiler](https://www.maptiler.com/cloud/pricing/) and
[Convex](https://docs.convex.dev/production/state/limits).
