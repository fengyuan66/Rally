# Site plan: Lobby, Supervision and Safehand round

**Opened 2026-12-24, closed 2026-12-25.** This was the working map and checklist for
building the features below. Everything still open has moved to [plan.md](plan.md), so
this file can be deleted.

| Read for | Where |
|---|---|
| What to build and the decided rules | [command-ontology.md](command-ontology.md), [supervision-mode.md](supervision-mode.md), [safehand.md](safehand.md) |
| The project lead's own words, the best guide to intent | [vision-notes.md](vision-notes.md) |
| The picture (private, read only) | [Whiteboard](https://claude.ai/artifact/W7dsQp2sVFjsq8PeGXMZav) |
| Backend rules, always first | [guidelines.md](../convex/_generated/ai/guidelines.md) |

**Roles.** The project lead starts each job by clicking its card and approves every merge.
The manager (the chat that wrote this plan) hands out cards, inspects the
work, merges it once approved, and keeps this file current. Each worker does one
job on its own branch.

## 1. Order of work

```
Stage 1            Stage 2                  Stage 3                Stage 4
J1 Foundation  --> J3 Lobby             --> J6 Lobby robots    --> Final walkthrough
J2 Room prep   --> J4 Supervision           J7 Helper and copy     (manager)
                   J5 Safehand              J8 Afterwards
```

Jobs in one stage run at the same time. A stage starts only when **every** job in
the stage before it is inspected and merged. Cards for a stage appear at that
point, so there is never a card on screen that is unsafe to click.

## 2. Checklist

| Job | What | Built | Inspected | Merged |
|---|---|---|---|---|
| J1 | Foundation: friends, blocking, invites, inbox, age, all new tables | ✅ | ✅ | ✅ |
| J2 | Room prep: empty slots for new panels; trip stops and vote options on the map | ✅ | ✅ | ✅ |
| J3 | Lobby: raise a hand, look around, parties, manual invites, minimum yeses | ✅ | ✅ | ✅ |
| J4 | Supervision mode | ✅ | ✅ | ✅ |
| J5 | Safehand, "let a friend know", phone and browser alerts | ✅ | ✅ | ✅ |
| J6 | Lobby robots, and the robot's suggestion when it is quiet | ✅ | ✅ | ✅ |
| J7 | Helper robot, and copying a Notion | ✅ | ✅ | ✅ |
| J8 | Afterwards: add each other, go back as a party; demo data | ✅ | ✅ | ✅ |
| Final | Whole-app walkthrough, documents updated, this file deleted | ⬜ | ⬜ | ⬜ |

## 3. Site rules for every worker

1. **Stay on your own branch.** Commit there. Do not push, open a pull request or
   merge. The GitHub repository is public and these ideas are not published.
2. **Never touch the shared database.** The `dev` deployment in the main folder's
   `.env.local` is shared, and pushing one branch's tables to it breaks everyone
   else. Do not copy that file. In your worktree run `npm ci`, then set up a
   **private local** one: remove any Convex lines from the worktree's own
   `.env.local`, then run `CONVEX_AGENT_MODE=anonymous npx convex dev`. It needs no
   login. Never use `--prod`.
   The Convex tool rewrites `AGENTS.md` and `CLAUDE.md`. Do not commit that; put them
   back with `git checkout -- AGENTS.md CLAUDE.md`.
3. **Keep to your files** (listed per job). If you must touch another, keep it to a
   few lines and name it in your report.
4. **Do not edit `DOCUMENTATION/`.** This overrides the usual instruction to update
   it. Put what should change in your report; the manager writes it. The new notes
   are not committed yet, so read them from the main folder:
   the main folder's `DOCUMENTATION/`.
5. **Rules live on the server.** A hidden button is not a rule. Take the caller from
   the session, never from an argument, as `convex/identity.ts` does.
6. **Test what matters.** Use `convex-test` for every rule in your job. Before you
   finish: `npx tsc --noEmit`, `npm run lint`, all tests, and a try in the browser
   where a screen changed.
7. **No real secrets.** Do not print, copy or commit keys. AI calls go behind one
   function that tests can replace with a fake.
8. **Small doubts: choose the sensible option and note it.** Stop and ask only if a
   decided rule cannot be met.
9. **Final report:** what works, what does not, choices you made, files touched, how
   you tested, and anything the documents should say.

## 4. Shared parts (built in J1, used by everyone)

J1 adds **all** tables and fields at once, so later jobs do not fight over
`convex/schema.ts`. Names may change if J1 has a good reason; later jobs follow the
merged code. New fields on existing tables are optional, so old rows stay valid.

| Table or field | Holds | Used by |
|---|---|---|
| `friendships` | Request and acceptance between two people | all |
| `blocks` | Who blocked whom | all |
| `notionInvites` | One row per Notion and person: sender, sent by `person`, `helper` or `robot`, reason, sponsored or not, answer | J3, J6, J7 |
| `notifications` | Inbox item: kind, text, link, read or not | all |
| `pushSubscriptions` | Where to send phone and browser alerts | J5 |
| `statuses`, extended | The raised hand: who it is open to, custom list, `now` / `tonight` / `weekend`, expiry, party | J3, J6 |
| `lobbyVisits` | Who is looking around, only ever shown as a count | J3 |
| `parties`, `partyMembers` | Friends going in together | J3, J6, J8 |
| `notions`, extended | Minimum yeses, answer-by time, gathering / confirmed / fell through, copied from | J3, J6, J7 |
| `users`, extended | Birth date, "use my past activity" permission, robot marker | J1, J6, J7 |
| `supervisions`, `supervisionReports`, `supervisionLocations`, `supervisionMessages` | Supervision mode | J4 |
| `safehands`, `safehandIncidents` | Safehand | J5 |

**One place decides who may meet whom** (`convex/access.ts`). Every list, invite and
robot goes through it:
- Blocked in either direction: never shown to or put with each other.
- **Friends only:** hidden from strangers, and robots include you only in plans made
  up of your friends.
- **Strangers only:** shown to, and matched with, people who are not your friends.
- **Custom list:** only the people on it. **Anyone** is the default.
- **Under 18:** never with strangers, whatever they chose. They can join only when
  everyone in the plan is their friend, and a stranger cannot join afterwards. The
  refusal says the plan is only open to friends of everyone in it, so it does not
  reveal who is under 18. No birth date given means treated as under 18.

**Being invited is not being in.** Today, `insertNotion` makes invited people members
at once. After J1, it sends invites, and only a yes makes a member. The same invite is
never sent twice to one person.

**Helpers J1 built.** Use these; do not write your own version.

| File | Helpers |
|---|---|
| `convex/access.ts` | `loadCircle`, `mayMeet`, `mayJoin`, `joinRefusal`, `assertMayJoin`, `hasStrangers`, `handOf`, `isHandUp`, `maySeeHand`, `mayMatch`, `mayInvite`, `areFriends`, `isBlocked`, `memberIds`; from an action, `internal.access.checkMatch` |
| `convex/invites.ts` | `sendInvite` (check the sender with `requireMember` first), `withdrawInvites`, `withdrawInvitesBetween` |
| `convex/membership.ts` | `addMember`, the only way in after creation; `memberCount`, `hasEnded`, `assertNotEnded` |
| `convex/notifications.ts` | `notify`, the only way to write to the inbox |
| `lib/` | `isUnder18`, `isValidBirthDate`, `errorText` |
| `convex/test.setup.ts` | `person`, `befriend`, `makeNotion`, `raiseHand` for tests |

**Helpers stage 2 built.**

| File | What to call |
|---|---|
| `convex/hands.ts` | `visibleHands(ctx, viewerCircle, { lat, lng, radiusMeters }, limit)`: groups of raised hands someone may see. `partyMemberIds`, `partyOf`: match a party whole, never part of it. The rows are full ones; never return them to a browser |
| `convex/planMinimum.ts` | `setMinimum(ctx, notionId, { minYeses, answerBy })`; counts the owner, at least 2. Confirming, falling through and hands going back up then happen by themselves |
| `convex/parties.ts` | `inviteToParty(ctx, { fromUserId, toUserIds, fromNotionId? })`; with `fromNotionId`, people who shared that Notion may be asked, not only friends |
| `convex/geo.ts` | `roughArea`: use it before storing or returning where a person is |
| `convex/notifications.ts` | `notify` also alerts phones now. Optional `lockScreen` (anyone may read it) and `alertForMs` |
| `components/` | `LobbyRobot` (J6's slot, `READY`), `InviteCard` in `InboxPanel.tsx` (inbox and Lobby; J7's "Copy it" goes in its button row), `CreateNotion` with `embedded`, `submitLabel`, `startMood`, `onCreated` |
| `lib/` | `when.ts` is raised-hand times, `clock.ts` is showing times on screen |

`planState === "fell_through"` means the plan never happened: no reviews, no recap. For demo
data, a friendship and a membership must be older than the supervision row, or it counts as ended.

Use `ConvexError` for any refusal a user should read; a plain `Error` loses its text
in production.

## 5. The jobs

### Stage 1

**J1 Foundation.** Section 4, plus the screens people need for it.
- Friends: request, accept, decline, remove, block, unblock. Find people by a personal
  friend link or code, or from a Notion you share; no public search of all users.
- Inbox: invites with yes / no, and other notices. One `notify()` helper.
- Birth date and the past-activity permission (off by default) in the profile. A birth
  date is never shown to others.
- The safety note, recommending a public place. It shows when a stranger, or a robot on
  their behalf, invites you, and when you join a Notion on the map that has strangers in
  it. It never blocks.
- Set up `convex-test`, and one `npm test` that also runs the places tests.
- *Files:* `convex/schema.ts`, `access.ts`, `friends.ts`, `invites.ts`,
  `notifications.ts`, `notions.ts`, `identity.ts`, `users.ts`; `app/page.tsx`; new
  friends, inbox and safety-note components; `ProfileEditor`, `NotionCard`.
- *Done when:* two people can become friends, one invites the other, and they are only
  in after saying yes. Blocking and every under-18 rule are covered by tests.

**J2 Room prep and map links.** The room page has one owner now, so later jobs can fill
in their own panel without colliding.
- Add placeholder components `SupervisionPanel`, `SafehandPanel`, `LetFriendKnow`,
  `HelperPanel` and `AfterwardsPanel`, wired into the room page. Each file exports
  `READY = false`, and the page hides it until its own job sets that to true.
- Finish what [collabmap.md](collabmap.md) CM4 says is done but is not: located trip
  stops drawn in order as a numbered path, and "view on map" for trip stops and vote
  options.
- *Files:* `app/notion/[id]/page.tsx`, `RallyMap.tsx`, `TripPlanner.tsx`,
  `VotingPanel.tsx`, the placeholders. Not `convex/`.
- *Done when:* the map shows the numbered path, "view on map" moves the map, and no
  placeholder is visible.

### Stage 2

**J3 Lobby.**
- **Find Your People** opens the **Lobby**; **Raise my hand** is inside it. Choose who
  (anyone by default), when, a mood and a few words. Replaces `DownForSomething`.
- Look around first: see who is there and plan by hand, but get no invites until your
  hand is up. Others see only a count of people looking around.
- Parties: friends raise one hand together; everyone in the party agrees to join it.
- See people in the Lobby, make a Notion, and invite them. Show a rough area, never
  someone's exact position, including on the home map.
- Minimum yeses and an answer-by time (`convex/planMinimum.ts`): optional when a person
  makes the plan. If it falls short, tell people and put their hands back up.
- When nobody is there: say so and queue them.
- It should feel like a living lobby, not a form.
- *Files:* `convex/statuses.ts`, `lobby.ts`, `parties.ts`, `planMinimum.ts`; the Lobby
  page and components; `app/page.tsx`.

**J4 Supervision mode.**
- Choose a friend as supervisor for a Notion; they accept. The supervised person starts
  it, always sees it is on, and can stop it at any time, which tells the supervisor.
- The supervisor sees the plan, the reports and a chat. Reports: arrived, moving on,
  heading home, home safe. A late one alerts the supervisor.
- Location sharing is a toggle, off by default, for that person only and only while the
  Notion runs. On the web it works only while Rally is open; say so on screen.
- Location history is deleted by a scheduled job after 60 days.
- The supervisor finds it from a notice and from a line in `FriendsPanel.tsx`.
- *Files:* `convex/supervision.ts`, `SupervisionPanel.tsx`, `FriendsPanel.tsx`, a
  supervisor page.

**J5 Safehand and alerts.**
- Safehand, with or without a Notion: goes off if you do not press a button in time, or
  do not confirm you are back in an area in time (one location read when you tap).
- The timer runs on the server. It asks "Are you okay?" first, with time to cancel.
- The contact agrees beforehand. Choose alert or distress, and what to send: last known
  location, the plan, a message. Log every incident.
- Distress says what to do and when to call emergency services, and that Rally does not.
- "Let a friend know you're there": one tap sends the automatic message with the plan attached.
- Phone and browser alerts behind `notify()`. An inbox message nobody sees is no use in
  an emergency: if the contact has no working alerts, tell the user before they rely on it.
- Outside a Notion, it is reached from the profile (`ProfileEditor.tsx`) and has its own page.
- *Files:* `convex/safehand.ts`, `ProfileEditor.tsx`, `push.ts`, `notifications.ts`; `SafehandPanel.tsx`,
  `LetFriendKnow.tsx`, the service worker.
- *Shared file:* `convex/crons.ts` is new in both J4 and J5; the manager joins them.

### Stage 3

**J6 Lobby robots.**
- They look at raised hands, times, moods, parties, the map and opening hours, then draft
  Notions and invite people. They plan for the majority **and** for people who do not fit
  it: after the main plans, look again at everyone left without one.
- Acting alone, they use public places only, and never remote trails or forests.
- The AI picks the minimum yeses. A sponsor only wins a tie, and the invite says so.
- The server checks every AI answer against `access.ts`. The robot is not a person: the
  first to say yes becomes the owner. Creating a Notion makes its creator a member
  today, so robot plans need their own way in.
- When it is quiet, offer a next step, such as asking friends who like the same thing.
- Limit how often it calls the AI. Remove the old `buildNotion`.
- *Files:* `convex/robots.ts`, `ai.ts`, a small Lobby component.

**J7 Helper robot and copying.**
- In the room and while creating a Notion, ask the helper to do things with the planning
  tools. It acts with your permissions, no more.
- It can invite people who may like the plan. Past activity counts only for people who
  allowed it. No public-place limit, since it acts for a person.
- Copy a Notion from an invite: your own version, to change and launch. Do not copy the
  members, chat, password or invite link.
- *Files:* `convex/helper.ts`, `copyNotion.ts`, `HelperPanel.tsx`, `CreateNotion.tsx`, the inbox.

**J8 Afterwards.**
- When a Notion closes: add each other as friends, and go back to the Lobby as a party.
- Demo people and plans that show every feature, for the final walkthrough.
- *Files:* `AfterwardsPanel.tsx`, `convex/afterwards.ts`, `seed.ts`.

## 6. Inspection (manager, after each job)

- [ ] Read the whole change, not just the report. Compare it with this plan and the vision notes.
- [ ] Rerun type check, lint and every test.
- [ ] Try it in the browser as two people, including doing it wrong on purpose.
- [ ] Check the access rules, and that nothing private leaks.
- [ ] Send problems back to the same worker. Tell the project lead the result plainly.
- [ ] Merge only when the project lead says so. Tick the checklist, then put up the next cards.

**Final walkthrough.** Two friends and a stranger: raise hands, form a party, get a
robot's invite, copy it, ask the helper for changes, go under supervision, let a safehand
go off, close the Notion, go back as a party. Repeat the start as someone under 18.

## 7. Not in this round

| Left out | Why |
|---|---|
| Location while the phone is locked; Safehand on lost signal or being outside an area too long | Need the phone app |
| Real ID check, real payments, forgot-password email | Need an outside company and an account the project lead chooses |
| Offering supervision to families | Needs a check of child-privacy law first |
| Hide and Seek, our own map, more cities, robot personalities | Parked |

## 8. Log

- 2026-12-24: plan opened. Stage 1 cards put up.
- 2026-12-24: J1 (`claude/funny-bassi-98137a`) and J2 (`claude/silly-cohen-941909`)
  inspected together. Type check, lint, 107 tests and a production build pass, and
  both were tried in the browser as two people. The manager fixed two bugs on J1's
  branch: invited people could not join a private Notion from its room page, and
  leaving a Notion could still end in a no-show.
- 2026-12-24: approved. Stage 1 merged into local `master` (`b3998aa`), the shared
  `dev` database updated and the demo people reloaded. Stage 2 cards put up.
- Not tried: "Find my people" with the real AI (J6 replaces it).
- Small leftovers for the final walkthrough: the Trip tab scrolls sideways; a room
  opened without location access shows the whole world instead of the meeting point.
- 2026-12-24: J3 (`claude/eager-jones-e1ad61`), J4 (`claude/nostalgic-napier-f36734`) and J5
  (`claude/musing-jang-490378`) joined and inspected together: type check, lint, 213 + 21
  tests, a production build, 42 checks across the three features as six people, and a
  real-time Safehand run with nobody online (told the contact 23 ms after the deadline).
  The manager fixed one clash: the supervision badge covered buttons, so it is now a strip
  above the page. Once approved, merged into local `master` (`58ca16e`), shared `dev`
  database updated, demo people reloaded. Stage 3 cards put up.
- Not tried in stage 2: real phones, real GPS, real alerts (no keys yet), and Supervision's
  street map (the test browser drew no streets that day, on the older version either).
- For the project lead: a contact address for the alert keys; last position until "home safe"; who
  can moderate Rally.
- 2026-12-25: J6, J7 and J8 joined and inspected together: type check, lint, 346 + 21 tests, a
  production build, and 88 live checks with the pretend AI, one of them a full Safehand countdown.
  A try with a real AI was asked for first, so Groq was added for test databases only and the
  robots, helper and trip planner were tuned on what it did ([rate-limits.md](rate-limits.md)).
  Merged into local `master` (`e0c10d4`), shared `dev` database updated, new demo people loaded.
- Not tried yet: robots and helper in the shared database (no real hand was up), and GMI Cloud
  with the new instructions.
- 2026-12-25: a limit on guessing a plan’s join password merged (`33b19b3`). The project lead asked to keep
  the AI’s performance apart from the hard rules, so it has its own document: [ai-worker.md](ai-worker.md).
- 2026-12-25: final walkthrough done on a phone-sized screen, with two friends, a stranger and a
  15-year-old, and a quick look at a computer-sized one. The path in section 6 works, except that
  the safehand was answered in time on screen; it going off was checked by script (9 of 9).
  Found and fixed: tabs out of reach on phones, chat running over the buttons, "Make a plan" stuck
  in the Lobby, plans called off early treated as if they had happened, private plans readable by
  their web address, raw dates and error text. Both older leftovers are fixed too.
  355 + 21 tests, type check, lint, a production build and 85 live checks pass.
- 2026-12-25: approved. Merged into local `master` (`9bfa536`), shared `dev` database updated.
- Not tried: real phones, real GPS, real alerts, and walking directions (no key in the private copy).
- Round closed. Section 7 and the open points now live in plan.md.
