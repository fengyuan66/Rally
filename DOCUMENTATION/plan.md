# Rally — Feature Plan

Source: [`Daydream.md`](Daydream.md) (the vision text) and [`ExcalidrawPlan.svg`](../ExcalidrawPlan.svg) (the brainstorm board). This document is the main reference for development. Update it when a decision changes.

**Method note.** This document follows Simplified Technical English (STE / ASD-STE100) rules for sentence length, active voice, and word choice. The official ASD-STE100 dictionary file was not available on this machine. The word choices in this document match known rulings and common risk patterns from the skill's reference file, not a full check of the official dictionary. For a full check of the words, get the free official standard at asd-ste100.org.

**Terminology.** These terms repeat through the document. Each term has one meaning here, and the document uses the same term every time — it does not swap in a synonym.

| Term | Meaning |
|---|---|
| Rally | The name of the app and the company. |
| Notion | Rally's core unit: a group of people, a place, and a plan for one activity. |
| AI | The part of the app that reads user status and builds a Notion. |
| app | Rally's software program. The MVP is a web app; a phone app is a later phase. |
| ID check | A check of a government document that proves who a person is. |

---

## 1. Vision (from Daydream.md)

Rally is an AI system. Rally turns online activity into real, in-person activity.

Other apps solve only part of this problem. Tinder matches two people. Discord hosts a group chat. Partiful sets up one event. Rally works a different way: a user tells Rally what the user wants to do right now, and Rally builds a Notion — a group, a place, and a plan, together, at once.

**Example of CONNECT flow**

1. The user opens the Rally app and switches "I'm down for something." mode to on
2. The user picks a mood: 🍜 food, 🏀 active, 🎲 chaotic, 📚 productive, 🎉 surprise me, or any. User can also add specifications in their query that a reliable SLM can interpret.
3. Rally checks for active users near the user's specified radius. Example count in the source text: 247 users.
4. In under one minute, Rally builds a Notion. Example name: "Midnight Dumpling Run."
5. The Notion shows the group (Maya, Ethan, Leo, Sofia), a 12-minute wait, and an 8-minute walk.
6. The user selects JOIN. A room opens for this Notion only.
7. The group does the activity.
8. After the activity, the Notion room closes.

**Example of DISCOVER flow**

1. The user opens the Rally app and opens up the search / discover
2. The user picks some filters: 🍜 food, 🏀 active, 🎲 chaotic, 📚 productive, 🎉 surprise me, or any. User can also add specifications in their query that a reliable SLM can interpret.
3. Rally checks for Notions active in the user's specified radius.
4. User can then choose to join the notion
5. User joins the room of that notion, participates in relevant organizing activities if necessary, potentially given the privilege to use the tools
6. The group does the activity.
7. After the activity, the Notion room closes.

**Example of RALLY flow**

1. The user opens the Rally app and switches creates a Notion. If they are ID-verified, they can create public notions. Otherwise, they are restricted to private notions
2. User adds info and detail regarding the specific notion
3. User can invite their Rally friends or send invites via connected social media platforms to get friends to join. If the notion is public, they can expose their notion when ready
4. Users can choose to join the notion
5. Users can use the tools listed below (e.g., calendar for scheduling, collaborative itinerary search for planning what to do, budgeting tools, etc.)
6. The group does the activity.
7. After the activity, the Notion room closes.

**The deeper idea, in STE:** Rally is not only an event app. Rally is a live market for people's free time. At any time, people want to do something. At the same time, other people near them want to do something too. These people do not meet, because it is difficult for people to plan together on short notice. Rally solves this: Rally turns a want into a real activity, without extra work from the user. In addition, it is an OS also allows friendgroups to better coordinate activities beyond making a new Discord groupchat every time to plan.

**Business idea, in STE:** a future social network does not try to hold a user's attention inside the app. Instead, it moves the user into a real, offline activity. This is Rally's business idea.

---

## 2. Features (top row of the board)

The board places these notes in one row, left to right, under two large labels: "Rally" and "Features." The list below keeps that left-to-right order.

**Brainstorming** — a label on the board, not a feature. It marks this area as open space for new notes.

**AI trip planner.** This AI tool builds a schedule for a Notion. More than one member of the Notion can edit the schedule together. The tool shows travel time and route on the map.

**Project status note (from the board).** The team is in the planning stage now. Events already happen in person. The team plans custom stages for the project.

**About-me profile.** Each user writes a short profile. Other users read it, so they understand the user better than from a username alone.

**Scheduling tool.** This tool works like Calendly. A user sets open times, and other users pick a time from the list.

**Voting tool.** Members of a Notion vote on a choice, such as a restaurant. The board note says a vote is hard to run without this tool.

**Equipment list.** The app shows a list of items a member needs for the activity.

**Bill-split tool.** The app splits the cost of an activity between members of a Notion.

**Map interface.** The app shows a 2D map as the main screen. The map is not one tab among many — the board note marks it "CENTRAL COMPONENT," so it is the home screen of the app.

**AI Notion builder.** This AI reads each user's status. From these statuses, the AI builds a new Notion: a group, a place, and a plan. *(The board draws a direct connector line between this note and "Looks at ppls statuses" — the two notes are one idea, split across two sticky notes.)*

---

## 3. Notions (lower part of the board)

The board does not put one label on this part. Every note in it names or describes a "Notion," so this document groups them under that word. Positions below are the note's real position on the board, read top to bottom.

### 3.1 Where a Notion comes from

The board draws a straight connector line between these two notes, so they are a direct pair on the source board:

- **User-made Notion** — a user sets the activity by hand.
- **AI-made Notion** — the AI builds the Notion (see the AI Notion builder in section 2).

### 3.2 Notion types

Three notes sit in the next row of the board:

- **Public Notion** — board quote: *"Anyone can join."*
- **Private notion** — board quote: *"Add friends on Rally and plan together."*
- **Business / Sponsored Notion** — a business sets up or pays for the Notion.

### 3.3 Supporting systems

Four notes sit in the next row of the board:

- **Account info** — the app stores account data for accountability and security.
- **Lobby system** — board quote: *"robust customisation. People can set caps, etc."* The owner of a Notion controls these settings.
- **Name-and-password join** — a user joins a Notion by its name and password, not by a friend request. The board note ties this directly to the "add friends" problem in section 4.
- **Outside connections** — the app connects to Discord groups and other social apps.

### 3.4 Two open questions from the board

The board states these two questions as open, not as decided features:

- *"What if user don't come to too many events they signed up?"*
- *"What if user is dangerous or likes to beat up someone?"*

### 3.5 Notes placed under the two questions

The board places three more notes below the two questions above. This document keeps the pairing exactly as drawn:

- Below the no-show question, the board places: *"Checkin System? w/ location sync?"* — the board still carries a question mark on this note. This document answers it. The decision is in section 5, under "Check-in system": one opt-in check against a 150 m ring at the place, no background location polling, and no stored coordinates.
- Below the danger question, the board states, without a question mark: a Public Notion is open to a user only after an ID check.
- Near both questions, the board adds a third note, also without a question mark: a review system, tied to one specific Notion, for accountability after the activity.

### 3.6 Contact sharing after a Notion

One more note sits near section 3.3: *"If all goes well can expose user contact they choose so ppl they hang out with can add eachother with ease."* In STE: after a Notion, the app gives the user an option to share contact details with other members the user picks. The user picks this option — the app does not do it without the user's choice.

---

## 4. Build order (added guidance, not from the board)

The board does not set a build order. This order is this document's own suggestion, based on the vision in section 1. Treat it as a starting point for planning, not as a rule from the source material.

1. **Core loop:** the AI Notion builder, the Notion room (join, countdown, close), the map interface.
2. **Trust:** the ID check for Public Notions, the review system, a decision on the check-in question.
3. **Private use:** Private Notions, name-and-password join, about-me profiles, opt-in contact sharing.
4. **Group tools:** the voting tool, the scheduling tool, the bill-split tool, the equipment list, the AI trip planner.
5. **Growth:** outside connections (Discord, social apps), Business / Sponsored Notions, the lobby system.

---

## 5. Open questions (need a decision, not yet answered by the board)

- **Check-in system — DECIDED.** The board marked this with a question mark. The decision is below. It follows the steer in this section: an opt-in check, not constant location tracking.

  **What starts a check-in.** A check-in record starts when a user joins a Notion. The record starts in the `pending` state. The app does not read the user's location at this time. The user makes the check-in when the user is at the place. The user selects one button, "I'm here." Only then does the app read the device location one time. This is the only location read for a check-in. The app does no background location polling.

  **The geofence.** Each Notion has a check-in ring around its place. The radius is 150 m. The map draws this ring (see [map.md](map.md)). The app compares the one location read against the ring:
  - Inside the ring: the record becomes `arrived`.
  - Outside the ring: the record stays `pending`. The app tells the user the distance to the place. The user can try again.

  A user who does not want to give a location can select "Can't share location." The record then becomes `unverified`. This is not a no-show. It shows in the room as a check-in that has no location proof.

  **What happens after a no-show.** The app marks no-shows only when the owner closes the Notion. At that time, each record still in the `pending` state becomes `no_show`. A no-show is a record, not a punishment. The app does not ban a user and does not block a join. The count of past no-shows shows on the user profile, next to the review system in section 3.5. The group reads this count and decides for itself. A stronger rule needs real use data first. Do not add one before then.

  **Exactly what location data the app stores.** The `checkIns` table stores, for each member of each Notion:
  - the Notion id and the user id;
  - the state (`pending`, `arrived`, `unverified`, or `no_show`);
  - the time of the check-in;
  - the distance in meters from the place, rounded to 10 m, and only when the user made a check-in.

  **The app does not store the user's latitude and longitude for a check-in.** The browser gives the coordinates to the mutation, the mutation makes the distance from them, and the mutation writes only the distance. One number per Notion per user, and no track of where a user was at any other time.
- **How Rally forms plans by itself — BUILT on the web (2026-12-25).** The Lobby, raised hands, parties, the robots, the helper and copying a plan are all built (section 6). See [command-ontology.md](command-ontology.md).
- **Supervision mode — BUILT on the web (2026-12-24).** An opt-in exception to the check-in rule above: only while supervision is on, the plan has started and the person has turned sharing on, and only while Rally is open on their screen. Positions are deleted after 60 days. See [supervision-mode.md](supervision-mode.md).
- **Safehand — BUILT on the web (2026-12-24), not yet tried on a real phone.** The timer runs on the server. Alerts by lost signal, or by being outside an area too long, need the phone app. How it can fail: [safehand-limits.md](safehand-limits.md). See [safehand.md](safehand.md).
- **Last location until "home safe" — OPEN (raised 2026-12-24).** When a plan ends, the supervisor stops seeing the last location at once, even if "home safe" never comes, which is when it would matter most. Claude's suggestion, not decided: keep showing the last known location until "home safe" arrives, or until the 12 hours for reporting it run out. It shares a little more than the rule "it ends with the plan", so the supervised person should be told before they start.
- **Removing bad accounts and plans — OPEN (raised 2026-12-24).** Nobody can take down an account or a plan from inside Rally. People can only block each other. To decide: who may do it, how someone reports a person or plan, and what happens to the plans of a removed account. **Must be solved before real strangers use the Lobby.**
- **AI status input:** what counts as a user "status" for the AI Notion builder — a direct tap from the user, or a guess by the app? Where does the first pool of active users come from before the app has many users in one area?
- **Contact sharing — DECIDED.** The board left the exact opt-in steps open, and section 3.6 asked whether a user can turn sharing off after the fact. Both questions now have an answer, and the feature is built (see M5).

  **The exact opt-in steps.** The option shows only after the Notion closes, on the room's "📇 Contacts" tab. The default is share-nothing: the app shows no contact detail until the user acts. For each other member, the user selects "Share contact," types the details to expose, and selects "Share." A contact detail is one of three fields — an email, a phone number, or one social handle. The user picks the member and the fields each time. The user can fill the email field from the account email with one button, but must confirm it first. The app never sends an auth email on its own. A member reads a detail only if another member shared that detail with that member.

  **Turn sharing off after the fact.** Yes. Each share is revocable. The user selects "Revoke" to remove a share, or edits a share to expose fewer fields. The server deletes the row, so the detail no longer goes to that member.

  **What the app stores.** The `contactShares` table holds one row per (Notion, sharer, recipient). Each row holds only the fields the sharer typed and confirmed — never a copy of an auth email the user did not choose. The query returns a row only to the recipient the sharer named.
- **Business Notion rules — DECIDED.** The decision is below. It answers both parts of the question: how a Business / Sponsored Notion looks different on screen, and what the lobby gives the owner.

  **Who may make one.** A Business Notion shows on the map to every nearby stranger, the same as a Public Notion. So it uses the same gate: the creator must pass the ID check from section 3.5. On top of that, the creator must pay for the listing. Both rules run on the server ([convex/notions.ts](../convex/notions.ts) and [convex/sponsorship.ts](../convex/sponsorship.ts)), not only in the form.

  **The payment is a stub.** Rally has no payment vendor yet. [convex/sponsorshipProvider.ts](../convex/sponsorshipProvider.ts) fakes the charge. It follows the same pattern as the ID-check stub in section 3.5: the vendor hides behind one interface, and the rest of the app sees only the decision and an opaque reference. No real money moves. To go live, replace that one file. The Notion stores the business name, the provider name, the reference, and the amount — never a card number.

  **How it looks different.** A Business Notion has its own pin color on the map (orange). Its preview card and its room header show a "Sponsored" badge with the business name. A Public or Private Notion shows neither. This is the only visible difference; the join flow is the same.

  **What the lobby gives the owner.** The owner of any Notion controls these settings (section 3.3). Each setting is optional, so an AI-made Notion and the demo seed keep working with none of them set:
  - a member cap (the first setting, already shipped in M4);
  - an approval-required join. When on, a person who finds the Notion on the map asks first, and the owner lets them in. The invite link and the name-and-password door skip this, because the owner already gave those out;
  - an end time. After it, nobody new can join;
  - a short "house rules" note, shown to everyone who joins;
  - a join password, and a way to burn the invite link (both shipped in M4).
  Every rule runs on the server. A member cap cannot go below the people already in the room, and an approval into a full or ended room fails the same way a direct join does.


---

## 6. Development roadmap

Section 4 gives the order of the work. This section gives the milestones. Each milestone has a definition of done. Do the milestones in order. A milestone is complete only when its definition of done is true — not when its code is written.

**Status as of 2026-08-23.** M0 through M4 are built and meet their definition of done. Every *build* item of M5 is now done too — Business / Sponsored Notions, the expanded lobby, Discord outside connections, and opt-in contact sharing all shipped. M5 stays 🚧 only because its definition of done needs real-user validation and a mobile decision with evidence behind it, which no amount of code can supply on its own. Status markers (✅ / 🚧 / ⬜) are added to each milestone heading; the prose under each one is unchanged from the original plan except where a status note is added.

### Locked stack decisions

These decisions are made. Do not revisit them without a reason recorded here.

| Concern | Choice | Note |
|---|---|---|
| Framework | Next.js, App Router, TypeScript | Convex has an official Next.js path. |
| Styling | Tailwind CSS | |
| Backend and realtime | Convex | Reactive queries give the live map and the live room for free. |
| Map renderer | MapLibre GL JS | Free fork of Mapbox GL JS. See [map.md](map.md). |
| Map tiles | MapTiler | Free tier: 100,000 tiles a month, non-commercial. Style URL plus a public key. Limits and alternatives are in [map.md](map.md). |
| AI | GMI Cloud | OpenAI-compatible. `https://api.gmi-serving.com/v1/chat/completions`. Every call goes through [convex/ai.ts](../convex/ai.ts). Test databases can use Groq or a pretend AI ([scripts/pretend-ai.mjs](../scripts/pretend-ai.mjs)) instead; the real site cannot. All limits: [rate-limits.md](rate-limits.md). |

**Deferred on purpose.** The app does not use the `@convex-dev/geospatial` component or the `@convex-dev/presence` component yet. At MVP scale — hundreds of active users in one area — a plain latitude/longitude filter and a `lastSeenAt` timestamp do the same job with less setup. The geospatial component is also still in beta. Add these components when a real query gets slow, not before.

**Keeping database reading bounded.** Open Notions and active statuses are read through a latitude-range index (`by_state_and_lat`, `by_active_and_lat`), so the app does not read the whole world to show one neighbourhood. Chat loads the newest 50 messages and fetches older ones on request.

**Key safety.** The GMI Cloud and Groq keys are server keys. They live in the Convex environment, not in `.env.local` and never in client code. The MapTiler key is a public key and can go in `.env.local`.

### M0 — Scaffold ✅ done

Set up the project: Next.js, TypeScript, Tailwind, Convex, and MapLibre. Put a full-screen map on the home screen. Center the map on the user's location, with a fixed fallback center if the browser refuses.

*Done when:* `npm run dev` shows a full-screen map, and `npx convex dev` connects without an error.

### M1 — Core loop ✅ done

Build the CONNECT flow from section 1, end to end. A user switches on "I'm down for something," picks a mood, and adds free text. The AI Notion builder reads the active statuses near that user and builds one Notion. The user selects JOIN and enters a room. The room holds a live message list. The owner closes the room after the activity.

*Done when:* two browser sessions each broadcast a status, one session triggers a build, both sessions land in the same room, and a message sent in one session appears in the other without a refresh.

Its screen, "Down for something", was replaced by the Lobby on 2026-12-24, and the AI Notion builder by the Lobby robots on 2026-12-25 ([convex/robots.ts](../convex/robots.ts)). Built as [convex/statuses.ts](../convex/statuses.ts), [convex/notions.ts](../convex/notions.ts), and [convex/messages.ts](../convex/messages.ts).

### M2 — Real map data ✅ done

Put every element from the map elements list in [map.md](map.md) on screen: Notion pins with a distinct style for each Notion type, a clustered layer of active users, a draggable radius selector, the mood filter bar, the Notion preview panel, the route and ETA line, and the "you are here" marker. Add the DISCOVER flow — the user filters and browses open Notions instead of asking the AI for one.

*Done when:* a user can find and join a Notion from the map alone, without the AI.

Built as [components/RallyMap.tsx](../components/RallyMap.tsx) and [components/DiscoverPanel.tsx](../components/DiscoverPanel.tsx). One element beyond the original map.md list shipped too: a real-venue dot layer sourced from Overture Maps and OpenStreetMap ([convex/places.ts](../convex/places.ts), [components/PlacePicker.tsx](../components/PlacePicker.tsx)), with a walking route/ETA line from [convex/walking.ts](../convex/walking.ts).

### M3 — Identity and trust ✅ done

Replace the development identity with real accounts. Add the about-me profile from section 2. Add the ID check, and gate Public Notions behind it. Add the review system tied to one Notion. The check-in question from section 5 is decided and built: one opt-in check against the Notion's geofence ring, with no-shows marked when the Notion closes.

*Done when:* a user without an ID check cannot create a Public Notion, and a user can leave a review after a Notion closes.

Built as [components/AuthGate.tsx](../components/AuthGate.tsx) / [components/SignIn.tsx](../components/SignIn.tsx) (`@convex-dev/auth`), [components/ProfileEditor.tsx](../components/ProfileEditor.tsx), [components/IdCheckPanel.tsx](../components/IdCheckPanel.tsx) + [convex/idCheck.ts](../convex/idCheck.ts), [components/ReviewPanel.tsx](../components/ReviewPanel.tsx) / [components/ReviewStanding.tsx](../components/ReviewStanding.tsx) + [convex/reviews.ts](../convex/reviews.ts), and [components/CheckInPanel.tsx](../components/CheckInPanel.tsx) + [convex/checkins.ts](../convex/checkins.ts).

**Local agent test sign-in.** `components/AgentTestLogin.tsx` and `app/api/agent-test-login/route.ts` are an isolated, opt-in development seam for live test agents. It appears only when `NODE_ENV=development` and all of these unprefixed values are set in the local `.env` or `.env.local`: `RALLY_AGENT_LOGIN_ENABLED=true`, `RALLY_AGENT_LOGIN_NAME`, `RALLY_AGENT_LOGIN_EMAIL`, and `RALLY_AGENT_LOGIN_PASSWORD`. The route reads the email and password only on the Next server and returns a normal Convex Auth session, never the password. It is a 404 outside development or when incomplete. Delete those two files and the `<AgentTestLogin />` line in `SignIn.tsx` to remove it completely.

**Caveat carried forward, not a gap in this milestone:** [convex/idCheckProvider.ts](../convex/idCheckProvider.ts) is a documented stub — it checks shape and age only, not a real document. The file is written so a real vendor (Persona, Stripe Identity, Veriff, Onfido, …) is a one-line swap (`idDocumentProvider`), but that swap has not happened. Treat the ID check as feature-complete for the milestone, not as production-ready trust and safety.

### M4 — Group tools ✅ done

Add the tools from section 2, each one scoped to a single Notion room: the voting tool, the scheduling tool, the bill-split tool, the equipment list, and the AI trip planner. Add the RALLY flow from section 1 — a user builds a Notion by hand and invites people to it.

*Done when:* a user can plan a full activity in one room without leaving Rally.

Built as [components/VotingPanel.tsx](../components/VotingPanel.tsx) + [convex/votes.ts](../convex/votes.ts), [components/SchedulingPanel.tsx](../components/SchedulingPanel.tsx) + [components/AvailabilityGrid.tsx](../components/AvailabilityGrid.tsx) + [convex/schedule.ts](../convex/schedule.ts) / [convex/availability.ts](../convex/availability.ts) (a LettuceMeet-style poll, beyond the original one-slot scheduling tool), [components/BillSplitPanel.tsx](../components/BillSplitPanel.tsx) + [convex/expenses.ts](../convex/expenses.ts), [components/EquipmentList.tsx](../components/EquipmentList.tsx) + [convex/equipment.ts](../convex/equipment.ts), and [components/TripPlanner.tsx](../components/TripPlanner.tsx) + [convex/tripPlanner.ts](../convex/tripPlanner.ts). The RALLY flow is [components/CreateNotion.tsx](../components/CreateNotion.tsx), [components/InvitePanel.tsx](../components/InvitePanel.tsx) / [components/InviteShare.tsx](../components/InviteShare.tsx), [components/JoinByName.tsx](../components/JoinByName.tsx), and [convex/joinSecret.ts](../convex/joinSecret.ts). The lobby's member cap (section 3.3) shipped as part of this flow (`memberCap` on the Notion, enforced in `convex/notions.ts`); the rest of the lobby-customization idea did not — see M5.

### M5 — Growth 🚧 started, not complete

Add outside connections to Discord and other social apps. Add Business / Sponsored Notions and the lobby system from section 3.3. Add the opt-in contact sharing from section 3.6. Evaluate a React Native app.

*Done when:* the web app proves the core loop with real users, and the mobile decision has evidence behind it.

**What has shipped toward this milestone:**
- ✅ **Business / Sponsored Notions.** The full flow now exists. A creator makes one in [components/CreateNotion.tsx](../components/CreateNotion.tsx) with the new "Business" visibility option and a business-name field. The gate mirrors the Public gate: the creator must pass the ID check, and must pay for the listing. The payment is a DOCUMENTED STUB in [convex/sponsorshipProvider.ts](../convex/sponsorshipProvider.ts), in the same style as the ID-check stub — swap one file for a real vendor. The create path runs through the [convex/sponsorship.ts](../convex/sponsorship.ts) action, which authorizes the (stubbed) charge and then calls `createInternal`; [convex/notions.ts](../convex/notions.ts) refuses type `"business"` without a payment record, and refuses it on any other type. On screen, a Business Notion keeps its orange map pin ([components/RallyMap.tsx](../components/RallyMap.tsx)) and now also shows a "Sponsored" badge with the business name on its card ([components/NotionCard.tsx](../components/NotionCard.tsx)) and in its room header ([app/notion/[id]/page.tsx](../app/notion/[id]/page.tsx)). Section 5's open question is answered there.
- ✅ **Rest of the lobby system.** Section 3.3's "robust customisation" is now more than the member cap. The owner also controls an approval-required join, an activity end time, and a short house-rules note — all optional fields on `notions` ([convex/schema.ts](../convex/schema.ts)), all enforced on the server in [convex/notions.ts](../convex/notions.ts), all set at creation in [components/CreateNotion.tsx](../components/CreateNotion.tsx) and edited later by the owner in [components/InvitePanel.tsx](../components/InvitePanel.tsx). Approval-required joins use a new `joinRequests` table: a person who finds the Notion on the map asks first, and the owner approves or declines from the invite tab; the invite link and the name-and-password door skip the queue.
- ✅ **Outside connections (Discord).** An owner connects a Notion to a Discord channel with an outgoing webhook. The owner pastes the channel's webhook URL, and Rally posts the Notion — its title, place, and invite link — to that channel. The owner can also turn on message forwarding, which sends new room messages to the channel. Only the owner attaches, detaches, posts, or sees the stored webhook; the webhook is a secret and never goes back to a client except as a masked form. A post to Discord happens only on an explicit owner action, never on a render. The provider is behind one interface, so a second social app is a small change in one file. Built as [convex/connectionProvider.ts](../convex/connectionProvider.ts) (the swappable provider seam, same pattern as [convex/idCheckProvider.ts](../convex/idCheckProvider.ts)), [convex/connections.ts](../convex/connections.ts) (attach / detach / forwarding toggle mutations, an owner-gated `announce` action, and message forwarding scheduled from [convex/messages.ts](../convex/messages.ts)), the additive `notionConnections` table in [convex/schema.ts](../convex/schema.ts), and the room's Connect tab [components/ConnectionsPanel.tsx](../components/ConnectionsPanel.tsx) in [app/notion/[id]/page.tsx](../app/notion/[id]/page.tsx).

- ✅ **Opt-in contact sharing (section 3.6).** Built. The `contactShares` table ([convex/schema.ts](../convex/schema.ts)) holds each sharer's per-member, per-field choice, keyed by (Notion, sharer, recipient). [convex/contacts.ts](../convex/contacts.ts) has the `share`, `revoke`, and `forNotion` functions. Every rule is server-side: a user shares only their own details, only with a fellow member of a closed Notion, and reads a detail only if another member shared it with that user — the default is share-nothing. The UI is [components/ContactSharePanel.tsx](../components/ContactSharePanel.tsx), on the closed-only "📇 Contacts" tab in [app/notion/[id]/page.tsx](../app/notion/[id]/page.tsx). The two open questions for section 3.6 are answered in section 5 ("Contact sharing — DECIDED").

- ✅ **Friends, invites, inbox and the under-18 rule (2026-12-24).** People can be friends or block each other ([convex/friends.ts](../convex/friends.ts)); you find someone by their friend link or from a Notion you shared, never by search. Being invited no longer puts anyone in a Notion: only their yes does ([convex/invites.ts](../convex/invites.ts)). One file decides who may see, invite or join whom ([convex/access.ts](../convex/access.ts)): blocked people are never put together, and someone under 18, or with no birth date, can only be in a Notion when everyone in it is their friend. A birth date is typed in, not checked. A small note recommends a public place when strangers are involved. Leaving a Notion no longer leads to a no-show. `npm test` runs every test.

- ✅ **The Lobby (2026-12-24).** "Find Your People" on the home screen opens [app/lobby](../app/lobby/page.tsx); it replaces "Down for something". People raise a hand (who for, now / tonight / weekend, mood, a few words), look around as an anonymous count, go in as a party of up to 10, and invite each other by hand. A hand comes down by itself, or when its owner says yes to a plan. Other people only ever get the middle of a fixed area of about 550 m, never a position ([convex/geo.ts](../convex/geo.ts) `roughArea`). A plan can need a minimum number of yeses by a set time; if it falls short it closes, nobody is a no-show, and hands go back up ([convex/planMinimum.ts](../convex/planMinimum.ts)). Server: [hands.ts](../convex/hands.ts), [statuses.ts](../convex/statuses.ts), [lobby.ts](../convex/lobby.ts), [parties.ts](../convex/parties.ts).

- ✅ **Supervision mode (2026-12-24).** A friend agrees to follow along; the supervised person starts it, always sees a strip at the top of every page, and can stop it. Reports with due times, a late-report alert, a private chat and optional live location. "Home safe" can be sent for 12 hours after the plan. Unfriending, blocking, leaving or closing ends it at once. All rules are in [convex/supervision.ts](../convex/supervision.ts); the page is [app/supervision/[id]](../app/supervision/[id]/page.tsx).

- ✅ **Safehand, alerts and "let a friend know" (2026-12-24).** A server-run alarm asks "Are you okay?", waits five minutes, then tells a friend who agreed beforehand ([convex/safehand.ts](../convex/safehand.ts), [app/safehand](../app/safehand/page.tsx)). Every notice from `notify()` can also reach phones and browsers ([convex/push.ts](../convex/push.ts)); the lock screen never shows private details. **Alerts stay off until the deployment has its three VAPID keys** (steps in `.env.local.example`). "Let a friend know you're there" sends one automatic message with the plan's basics ([convex/letKnow.ts](../convex/letKnow.ts)).

- ✅ **Lobby robots (2026-12-25).** Every minute, if at least two hands are up, a robot looks at each area that has something new, drafts plans with real places and invites people ([convex/robots.ts](../convex/robots.ts), [robotWords.ts](../convex/robotWords.ts), [robotPlaces.ts](../convex/robotPlaces.ts)). It plans for the many first, then again for whoever is left over. People get half of the time left to answer, moved to the morning or the evening before if that is at night (`answerTime` in [lib/when.ts](../lib/when.ts)). The AI only sees labels, moods and the words on hands, never names, ages or positions, and the server checks every idea against [access.ts](../convex/access.ts). Public places only, no trails, no bars for anyone under 19. The first person to say yes becomes the owner. Nobody gets a second robot invite while one waits; after a "no thanks", not that place for 7 days nor that kind of outing for 24 hours. A sponsor only wins a tie, and the invite says so. When it is quiet, the Lobby robot suggests a next step ([lobbyRobot.ts](../convex/lobbyRobot.ts)).

- ✅ **The helper and copying a plan (2026-12-25).** In a room and in the create form, people ask the helper in their own words ([convex/helper.ts](../convex/helper.ts), [HelperChat.tsx](../components/HelperChat.tsx)). It has the asker's permissions and no more. Stops, votes, pins, gear and suggested times happen at once; removing things, inviting people, and changing or moving the plan wait for a tap. It cannot close a plan or touch passwords and links. Its AI does see the names of people it may suggest and the words on their hands. "Copy it" on an invite starts your own version, without the members, chat, password or link ([copyNotion.ts](../convex/copyNotion.ts)); from a private plan only what the invite shows is copied.

- ✅ **Afterwards and demo data (2026-12-25).** When a plan closes, its room offers to add each other as friends and go back to the Lobby as a party ([convex/afterwards.ts](../convex/afterwards.ts)). `npx convex run seed:seedVictoria` loads fifteen made-up people and nine plans that show these features: most in Victoria, and six people and three plans in northern Coquitlam, the main testing site. Every made-up plan's name starts with [TEST].

- 🚧 **The AI worker.** How well the AI does its job is tracked apart from the rules it works under: [ai-worker.md](ai-worker.md). Tried on Groq on 2026-12-25. The AI for the real site is not set up yet: GMI Cloud is the plan, untested with the new instructions.

- ✅ **Limit on guessing a join password (2026-12-25).** Ten wrong tries per person and thirty per plan name, then a wait. The invite link and joining by name share one count ([convex/joinGuesses.ts](../convex/joinGuesses.ts)).

- ✅ **Final walkthrough fixes (2026-12-25).** On a phone, a plan's room now fills the screen and every tab can be reached. Ending a plan asks first; before its start time, or while it is short of its minimum, that calls it off, so nobody is reviewed or a no-show and hands go back up (`callOff` in [convex/planMinimum.ts](../convex/planMinimum.ts)). Where and when a private plan is stays hidden from anyone not in it, invited, or waiting to be let in, even with its web address. A missing walking time no longer stops anyone from making a plan.

**What is still open, in build order:**
- ⬜ **Choose and set up the AI for the real site.** Without it there are no robots, helper or trip planner. See [ai-worker.md](ai-worker.md).
- ⬜ **Phone alerts and a test on real phones.** Alerts need three keys and a contact address. Real GPS, alerts and Safehand have never been tried on a phone.
- ⬜ **Left out of the Lobby, Supervision and Safehand round.** Location while the phone is locked, and Safehand on lost signal or on being outside an area too long, need the phone app. A real ID check, real payments and a forgot-password email need an outside company. Offering supervision to families needs a check of child-privacy law first. Still to decide: who can moderate Rally. Parked: Hide and Seek, our own map, more cities, robot personalities.
- ⬜ **Limits still missing before strangers use Rally:** walking routes per person, new accounts, and messages, friend requests and new plans. See [rate-limits.md](rate-limits.md), section 6.
- ⬜ **Rework navigation.** Walking routes can lead through a forest without a word, also at night. What was seen, the cause and what to decide are in [map.md](map.md), "To do: safer walking routes".
- 🚧 **Bulk places import.** Phases 1 and 2 are built, on the dev deployment only. Victoria and Metro Vancouver come from a bulk Overture import, the map loads whatever is on screen, and the place picker searches the whole city. A second monthly release has been imported with only its changes uploaded. Live Overpass lookups are removed, so other cities get no new places; the map and picker say so. Built as [scripts/places/import.ts](../scripts/places/import.ts), [convex/placesImport.ts](../convex/placesImport.ts) and the monthly [places-import.yml](../.github/workflows/places-import.yml). Phase 3 is built too (2026-12-21): the OpenStreetMap venues Overture misses come from the Geofabrik BC extract ([scripts/places/osm.ts](../scripts/places/osm.ts)), with opening hours ([lib/openingHours.ts](../lib/openingHours.ts)) that the AI builder uses to skip closed places, BC liquor service hours ([scripts/places/liquor.ts](../scripts/places/liquor.ts)), and a Data sources page ([app/sources/page.tsx](../app/sources/page.tsx)). Downtown Victoria now has 587 of 588 named venues of the kinds Rally lists; Metro Vancouver gets phase 3 at its next monthly import. Every kind of shop is in as well (2026-12-21), and the AI builder treats all kinds of place neutrally. Still open: grouping places by area if feedback says the map is cluttered, an ODbL review of mixing OSM and Overture venues, and production, which stays empty until the dev data is right. Details: [places-data.md](places-data.md).
- ⬜ **Mobile (React Native) evaluation.** Not started. The web MVP has not yet been evaluated with real users, which section 5's remaining open question ("AI status input" — where the first pool of active users comes from) also depends on.

---

# Tech Stack

**Platform order.** The MVP targets the web first, not a native mobile app. The team is not specialized in mobile development, and a web app is faster to build, test, and ship a first version. Mobile (React Native / Expo) is a later phase, once the web version proves the core loop. This changes the map library choice: the web MVP should use a JS map library (Mapbox GL JS or MapLibre GL JS) that runs in a browser, not a React Native map SDK.

The full stack decision table is in section 6. In short: Next.js, Convex, MapLibre GL JS with MapTiler tiles, and GMI Cloud for the AI.
