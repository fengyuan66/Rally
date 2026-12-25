# Command Ontology: the Lobby

**Status (2026-12-25): built on the web.** That is the Lobby, raised hands, parties, invites
by hand, minimum yeses, the safety note, blocking, "let a friend know", the robots, the
helper, copying a plan and "Afterwards". Where the code is: [plan.md](plan.md), section 6. This is how Rally's
automatic side should work. It covers the rules only; how well the AI does its job is in
[ai-worker.md](ai-worker.md). "Command Ontology" is our own name for this group of
features and does not appear in the app. Sub-document of [plan.md](plan.md).
Brainstorm board (private to the project lead):
[Rally Command Ontology](https://claude.ai/artifact/W7dsQp2sVFjsq8PeGXMZav).

## The idea in short

**The Lobby** is a real-life version of a Fortnite lobby. People go in, raise
their hands and wait together. Plans (Notions) form there, made by
people or by AI "robots", and go out as invites that anyone can accept or
decline. It should feel like a living lobby, not a rigid process.

It is for friends and strangers alike, and one plan can mix both.

## Names (decided 2026-12-24)

| Name | What it is |
|---|---|
| **Lobby** | The place where people and robots meet and plans form |
| **Find Your People** | The button that takes you into the Lobby |
| **Raise my hand** | What you tap in the Lobby to say you are up for something |

## How it works

1. **Go in and raise your hand.** Tap "Find Your People" to enter the Lobby, then
   "Raise my hand". You choose who you are open to: anyone (the default),
   friends only, strangers only, or a list you customise. You also choose when:
   now, tonight or this weekend. You can go in alone or as a party.
   You can also look around first: you see who is there and can make a plan
   yourself, but nobody invites you until your hand is up. Others see only how
   many people are looking around, not who.
2. **Wait in the lobby.** You see others with their hands up. If nobody is
   active in your search area, the app says so and queues you in the lobby.
3. **A plan forms, in one of two ways.**
   - **By hand.** You draw up a Notion with the Notion tools and invite friends,
     strangers or both from the lobby.
   - **By a lobby robot.** It roams the lobby, learns what people want, drafts a
     Notion and approaches the people it might suit.
4. **Each person answers.**
   - **Yes:** join the Notion's room.
   - **No:** decline.
   - **Copy it:** the AI gives you your own copy, for example to run it
     privately or change it. You launch it with your own settings.

A robot's Notion is the same thing as one a person makes.

## The robots

**Lobby robots** make plans of their own. They consider:
- people's interests and availability;
- context and the map;
- companies that sponsor Rally, which can influence what is recommended;
- **the few as well as the many.** They may favour plans that interest the
  majority, but also cater to people who do not fit those plans, or simply
  invite them anyway, since each person can accept or decline.

**Helper robots** work for the person making a Notion:
- in the planning room, you ask the helper to do things and build the plan
  together, as if talking with a teammate;
- when you publish, it can go and invite people the Notion may suit, using their
  current raised hand: location, interests and, if they allow it, past Rally
  activity and behaviour.

## House rules (decided 2026-12-24)

- **Honest sponsors.** A sponsor can win a tie between places that already fit,
  and the invite says it is sponsored.
- **A minimum number of yeses.** Each plan has a minimum and a time limit. If it
  falls short, everyone goes back to the lobby instead of to a half-empty meetup.
  When the AI makes the plan, the AI decides the minimum, to suit the activity.
- **No spamming.** Robots can invite freely, as long as they do not keep sending
  someone the same invite. There is no other limit on invites.
- **"Friends only" hides you.** Strangers do not see your raised hand, and robots
  leave you out when they make a general or strangers-only plan. Robots can still
  include you in a plan made up of your friends.

## More of the Lobby (decided 2026-12-24)

- **Raise your hand for later.** Now, tonight or this weekend. It is far easier
  to find people free at some point on Saturday than free this minute.
- **Go in as a party.** Friends raise one hand together, and robots treat them as
  a group. It makes meeting strangers less daunting and mixes friends with them.
- **Something to do when it is quiet.** Besides queueing you, a robot offers a
  next step, such as asking friends who like the same thing.
- **Afterwards.** The group can add each other and go back in as a party. This is
  how strangers become friends.

### Plans with strangers

| Who makes the plan | Where it can happen |
|---|---|
| A lobby robot, on its own | Public places only, such as restaurants, cinemas and parks |
| A person, by hand | Anywhere |
| A robot a person asked, so on that person's behalf | Anywhere |

People do want to join hiking groups formed online, so remote places such as
trails and forests stay allowed when a person is behind the plan. A robot acting
on its own does not pick them, even when they are inside a park.

**The safety note.** A small note recommends meeting in a public place. It does
not block anything. It appears when:
- a stranger, or a robot on a stranger's behalf, invites you to a Notion;
- you join a public or private Notion on the map that involves strangers.

**Blocking.** If you block someone, robots never put the two of you together.

**Let a friend know you're there.** A button that sends a friend one automatic
message, with the plan attached: "[Name] would like to let you know that they
plan to go [plan]." It is a basic accountability step. It is not the ordinary
share feature, and it is separate from
[supervision mode](supervision-mode.md), where someone follows the whole plan.

## The original messages

Word for word in [vision-notes.md](vision-notes.md).
