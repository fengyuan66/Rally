# Safehand policy

**Status (2026-12-24): built on the web, not yet tried on a real phone.** It covers
not pressing a button in time, and not confirming you are back in an area in time.
How it can still fail: [safehand-limits.md](safehand-limits.md). An optional, more tucked-away
setting that works anywhere in Rally, with or without
[supervision mode](supervision-mode.md). Sub-document of [plan.md](plan.md).

## The idea in short

A dead man's switch that you set up for yourself. If something you expected does
not happen, Rally tells someone you trust. It is especially useful for hiking.

## What can set it off

You choose one or more, for example:
- you are not in a certain area for an extended time;
- you do not return to an area by a certain time;
- your phone loses signal;
- you do not press a button by a certain time.

## What happens then

- **Someone is told.** You choose who: a friend, your supervisor or someone else.
- **They get what you chose to send**, which can include your last known location,
  your Notion plan and extra messages.
- **The incident is logged.**

You choose how serious each one is:

| Level | Fits |
|---|---|
| **Alert** | Something to check on, such as your phone losing signal |
| **Distress** | Something may be wrong, such as not returning to a community within 24 hours |

## Rules (decided 2026-12-24)

- **Ask the person first.** Before telling anyone, Rally asks "Are you okay?" and
  gives a short time to cancel. Too many false alarms and people stop reacting.
- **Rally keeps the timer, not the phone.** It must still go off when the phone is
  dead, broken or out of range, which is when it matters most.
- **The contact agrees beforehand**, and the message says what to do and when to
  call emergency services. Rally does not call them itself and should say so.

## Limits to remember

- Pressing a button by a set time can work on the website. Anything based on area
  or signal needs the phone app.
- Losing signal is normal on many trails, so on its own it suits an alert better
  than a distress.
