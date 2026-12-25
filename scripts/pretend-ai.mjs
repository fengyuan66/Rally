// A pretend AI, for trying the lobby robots, the helper and the trip planner without
// a key, a cost or anything leaving this computer. Its answers are simple and always
// the same. To use it with a deployment that runs on this computer:
//
//   node scripts/pretend-ai.mjs [what-was-asked.log]
//   npx convex env set PRETEND_AI_URL http://127.0.0.1:3999
//   npx convex env remove PRETEND_AI_URL      (when you are done)
//
// Tell the helper "plan it", "find people", "rename it" or "fill in the form", and
// "break" to see what happens when the AI is down. convex/ai.ts decides when it is used.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const PORT = 3999;
const log = process.argv[2];

/** The robots: people in the same mood who may go together, at the first place that suits. */
function lobbyRobot({ hands, places }) {
  const plans = [];
  const left = [...hands];
  while (left.length > 0) {
    const group = [left.shift()];
    for (const other of [...left]) {
      if (other.mood !== group[0].mood) continue;
      if (!group.every((hand) => hand.goesWith.includes(other.id))) continue;
      if (!group[0].times.some((t) => [...group, other].every((hand) => hand.times.includes(t)))) continue;
      group.push(other);
      left.splice(left.indexOf(other), 1);
    }
    const time = group[0].times.find((t) => group.every((hand) => hand.times.includes(t)));
    const place = places.find(
      ({ closedAt = [], tooFarFor = [] }) =>
        !closedAt.includes(time) && !group.some((hand) => tooFarFor.includes(hand.id)),
    );
    const people = group.reduce((sum, hand) => sum + hand.people, 0);
    if (!time || !place || people < 2) continue;
    plans.push({
      hands: group.map((hand) => hand.id),
      time,
      places: [place.id],
      minutes: 90,
      minimum: 2,
      title: "Good company",
      blurb: "A relaxed hour together.",
      why: "You all feel like the same thing.",
    });
  }
  return { plans };
}

function helper(said, { looked_up: [first] }) {
  const steps = [];
  if (/people/i.test(said)) {
    if (!first) steps.push({ do: "find_people" });
    else if (Array.isArray(first.found)) steps.push({ do: "invite", people: first.found.map((one) => one.people), why: "You seem fun." });
  } else if (/rename/i.test(said)) {
    steps.push({ do: "change_plan", title: "Renamed by helper" });
  } else if (/plan it/i.test(said)) {
    if (!first) steps.push({ do: "find_places", kind: "cafe" });
    else {
      steps.push(
        { do: "add_stop", what: "Coffee", time: "7:00 PM", place: first.found[0]?.place },
        { do: "start_vote", question: "Food?", options: ["Ramen", "Tacos"] },
        { do: "delete_everything" }, // Not a real step. Rally has to refuse it.
      );
    }
  } else if (/form/i.test(said)) {
    steps.push(
      { do: "set", title: "Picnic", words: "Bring snacks", mood: "food" },
      { do: "add_stop", what: "Market", time: "Noon" },
    );
  }
  return { say: "Here you go.", steps };
}

const tripPlanner = () => ({
  steps: [
    { label: "Meet up", timeLabel: "7:00 PM" },
    { label: "Grab a table", timeLabel: "7:15 PM" },
    { label: "Head home", timeLabel: "9:00 PM" },
  ],
});

function answer(messages) {
  const [rules, data] = messages.map(({ content }) => content);
  if (rules.includes("robot in the Lobby")) return lobbyRobot(JSON.parse(data));
  if (rules.includes("trip planner")) return tripPlanner();
  return helper(messages.at(-1).content, JSON.parse(data.slice(data.indexOf("{"))));
}

createServer(async (request, response) => {
  let body = "";
  for await (const part of request) body += part;
  try {
    const { messages } = JSON.parse(body);
    if (log) appendFileSync(log, `${JSON.stringify(messages)}\n`);
    if (messages.at(-1).content === "break") throw new Error("Asked to break");
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer(messages)) } }] }));
  } catch (cause) {
    console.error(String(cause));
    response.writeHead(500).end();
  }
}).listen(PORT, "127.0.0.1", () => console.log(`The pretend AI is at http://127.0.0.1:${PORT}`));
