# Ways a safehand could still fail to reach someone

Written 2026-12-24. Sub-document of [safehand.md](safehand.md).

Safehand is a backup. It is not a rescue service, and Rally never calls emergency services.

## The contact doesn't notice
- Their phone is off, silent, out of range, on Do Not Disturb, or blocking alerts from Rally.
- They are asleep, busy, or see it and don't act.
- Rally doesn't send reminders if the contact hasn't opened the message.

## The alert can't get to their phone
- They never turned alerts on. The message then waits in their Rally inbox until they open Rally.
  The user is warned first and must tick a box accepting this.
- They signed out of Rally or cleared their browser's data, which turns alerts off on that device.
  If it was their last device and Rally finds out, the user is warned.
- On iPhone, Rally isn't on the home screen, or was removed from it. Alerts need it there.
- The alert keys aren't set up on Rally's server. Then nobody gets alerts, only inbox messages.

## Something is down
- Rally's server is down: the contact is told late, once it is back.
- The push service (run by Google, Apple, Mozilla or Microsoft) is down: Rally tries 4 times over about
  6 minutes, then stops. The message stays in the inbox.
- "Sent" only means the push service accepted the alert. It doesn't mean anyone saw it.

## There is no second way through
- Each safehand has one contact. If that person can't be reached, nobody else is told.
- There is no text message or phone call.

## The message arrives but doesn't help enough
- The location is from the user's last tap, not where they are now. It can be old, or missing.

## The user's side
- They need a connection to turn it on, add time, or say they're safe.
- Someone who is fine but offline can't answer "Are you okay?" within 5 minutes, so their contact gets
  a false alarm. Too many of those and a contact may stop taking them seriously.
- If their phone's clock is wrong, the alarm can be set for the wrong time.

## Not tested yet
- Any real phone, Safari, Firefox or Edge.
- Tapping an alert to open Rally.
- A real location reading (the test used a pretend one).

## What would help most, if we want to go further
None of this is built or decided.
1. Test on a real iPhone and a real Android phone before anyone relies on it.
2. Remind the contact again if they haven't opened the message.
3. Allow a second contact.
4. Add text messages as a backup. These cost money for each message.
