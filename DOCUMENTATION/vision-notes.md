# Vision notes

The project lead's longer messages about where Rally is going, word for word, typos
included. A record of the thinking, not a spec: the linked documents hold the
cleaned-up version and later decisions. Add new ones at the bottom.

## 1. The premise (2026-12-24)

Became [command-ontology.md](command-ontology.md).

> I actually forgot a lot of what the "Find my people" feature does or even if we should even call it "Find my people". This is ironic because the big feature of rally is to not only serve as an os for people to organize social events but also an automated platform that creates these events. Let's create a whiteboard to brainstorm and discuss the premise of Rally's... let's call this section or broad group of features the Command Ontology

## 2. The Lobby (2026-12-24)

Became [command-ontology.md](command-ontology.md).

> Here's how I think it will work. Let me know if you have a better idea or an improvement.
>
> "FYP (Find Your People)" can be both AI and manual. Think of it like a real life Fortnite lobby. When you raise your hand you can choose friends-only, strangers-only, [CUSTOMIZABLE LIST]-only, or anyone (anyone is default in dropdown). There's a bunch of people inside, you can draw out a plan (Notion) using our Notion OS-command centre like tools, then send invites out to friends and/or strangers (whoever) in the lobby. They can either accept or decline. There's robots that roam the lobby as well. Robots walk around in this giant lobby lounge and looks around "hmm... let me learn what people want to do" (note here that the robot doesn't simply cater to the majority: the robot prioritizes forming plans that may interest majority but also has factor in which maybe the few people who cannot fit into the majorities plans also gets catered, or simply included anyways (since its up to the user if tthey accept or decline). Anyways, this little robot roaming around the lobby, once it gets intel on people's interests, availability, and considers many factors such as context, map, and even companies that sponsor rally to deliver an influence in recommending them, forms a plan (Notion). This Notion is basically the same thing as any other Notions created manually be people. This robot approaches a bunch of individuals "hey do you want to join this notion?" The default option is Yes, sure, let's join the room of this notion, or "no, I do not want to join this notion". However, you can also say "hey, this notion sounds good but I don't want to do it publicly (or I want to make some changes). Then you can copy the notion (AI gives you a copy) and you can launch that notion yourself with your settings.
>
> Different little robot lobbyboys (AI) are also available when you create a notion. You can simply ask the AI in the notion creation process to do something in the notion planning OS / room, so its almost like talking with you, we're able to work colalboratively to create a notion. When it comes to publishing your notion and inviting people, you can also use this AI to go forth and invite people who may be interested in this notion according to their current status / handraise (location, interests, past Rally activities and behaviours if allowed, etc.)
>
> So really, overall it's a lot less like a rigid bureaucracy and more like an emulation of a real lobby.
>
> Okay what I wrote down was pretty good. Feel free to jot this down on the whiteboard and save this somewhere as a note for the Command Ontology

## 3. Plans with strangers (2026-12-24)

Became "Plans with strangers" in [command-ontology.md](command-ontology.md).

> I approve of all 5. For the strangers piece though I'd make automated robot-generated notions be restricted to public places (e.g., restaurants, movie theaters, parks.) However, manual invites and robot-generated notions intiated by a user (and therefore on the behalf of the user) do not have any public place restrictions. However, a small note will appear when a stranger user (or robot on stranger user's behalf) sends a notion invite to you or when you join a public/private notion on a map involving strangers recommending public places. This is because there are places like trails and forests which are more remote, but people certainly have interest hiking in groups formed online

## 4. Letting a friend know, and Supervision mode (2026-12-24)

Became [supervision-mode.md](supervision-mode.md), and "Let a friend know you're
there" in [command-ontology.md](command-ontology.md).

> The share this plan with friend button is simply the sharing feature, which is independent and not necessarily a safety feature. Instead, we could have a "let a friend know you're there" button, basically sending an automated procedural message to a friend saying something like "[NAME] would like to let you know that they plan to go [PLAN]" with the plan attached (basic accountability action separate from supervision mode), which I guess could open up an entirely new "supervision" mode in Rally, which would be a use of its own. I know many parents who want their kids to go outside but wants updates on them. The "supervision" operation mode in Rally could basically serve as a reportative ATC. A person who wishes to be supervised draws their planned course of action using our notion planning OS (or just has a notion say passed on from invite or public notion), and they share it with the supervisor of choice. There are additional settings in there as well, the most important being a toggle for whether or not location sharing is enabled during the duration of this notion. In which case you would send your location to your supervisor. You can also chat with your supervisor in the supervision mode

## 5. Safehand (2026-12-24)

Became [safehand.md](safehand.md). The first line is about the suggestions for
Supervision mode.

> 1, 2, 3 except for 4. Location history might be needed for safety purposes. Maybe after 60 days
>
> Also, add an additional feature outside of supervision mode (in general) called the safehand policy. This is especially useful for when a user goes hiking and is a more obscure, optional setting. It's like a dead man's hand or an alarm that the user can set up themselves. Basically, if you are not in a certain periphery or area for an extended amount of time, do not return to an area around a certain block of time, loses signal, do not click a button by a certain amount of time, etc, etc, etc. Someone (could be your supervisor, a friend) will be alerted and the incident will be logged. The information you choose to send to that someone could include last known location, your notion plan, and additional messages. You can choose for it to either be a distress or an alert. Distress would be more appropriate say if you set a safehand for if you do not return to a community in 24 hours, and alert might be more appropriate say when your phone loses signal.

## 6. The office and the worker (2026-12-25)

Became [ai-worker.md](ai-worker.md).

> Also, the performance of the AI (non-deterministic element) is separate from the command ontology. It helps to split these two sections of development into different parts since an AI helper that malfunctions in its operations is an entirely different problem to resolve than a bad or broken hard logic in the command ontology portion. It's like the difference between a broken office and a bad office worker
