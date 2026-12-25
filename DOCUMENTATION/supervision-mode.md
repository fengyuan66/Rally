# Supervision mode

**Status (2026-12-24): built on the web.** Live location only works while Rally is open;
the rest needs the phone app. See plan.md section 6. A use of Rally in its
own right, separate from the Lobby. Sub-document of [plan.md](plan.md); it grew out of
[command-ontology.md](command-ontology.md).

## The idea in short

Someone going out shares their plan with a person they trust, who follows along
like air traffic control: they know the plan and receive reports as it unfolds.
One clear use is parents who want their kids to go outside but want updates.

## How it works

1. **Have a plan.** The person draws their planned course of action with the
   Notion planning tools, or uses a Notion they already have from an invite or a
   public Notion.
2. **Share it with a supervisor of their choice.**
3. **Choose the settings.** The most important is a toggle for sharing their
   location with the supervisor for the duration of the Notion.
4. **Go.** The supervisor gets updates, and the two can chat in supervision mode.

It is separate from "let a friend know you're there" (see
[command-ontology.md](command-ontology.md)), which is a single message, and from
ordinary sharing of a Notion.

## Rules (decided 2026-12-24)

- **Reports follow the plan.** Like a pilot's position reports: arrived, moving
  on, heading home. A late report alerts the supervisor. This works even with
  location sharing off.
- **Always in the open.** The supervised person starts it, always sees that it is
  on, and can stop it at any time. The supervisor is told when it stops. This
  keeps it from becoming a way to track someone secretly.
- **It ends with the plan.** Location sharing stops when the Notion ends.
- **Location history is kept for a while.** It may be needed for safety, so it is
  deleted after a set time, not straight away. Working figure: 60 days ("maybe").
- **Under-18s stay out of stranger plans.** They use plans with people they know.
  Privacy and child-safety law needs checking before this is offered to families.
- **Only that person.** The supervisor sees the supervised person's location,
  never the rest of the group's.
- **Home safe comes late.** It can be reported for 12 hours after the plan ends. A
  plan with no end time is supervised for at most a day.

## Not decided

- After the plan ends, the supervisor no longer sees the last position, even if
  "home safe" is late. Showing it until "home safe" arrives would help in trouble,
  but shares more than the rule "it ends with the plan". Tracked in plan.md section 5.

## What it changes elsewhere

- **Safehand.** A supervisor can be the person a [safehand](safehand.md) alerts.
- **Location.** plan.md section 5 says check-ins never track location in the
  background or store coordinates. That still holds for check-ins. Supervision
  mode would be a separate, opt-in exception.
- **Phone app.** A website generally cannot keep reading location once the phone
  is locked or the user switches apps. Live location therefore needs the phone
  app. Plan sharing, reports and chat can work on the web.
