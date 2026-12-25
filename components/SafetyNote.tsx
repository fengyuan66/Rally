/**
 * The small note recommending a public place (DOCUMENTATION/command-ontology.md,
 * "Plans with strangers"). Show it on an invite from a stranger or a robot, and
 * when joining a Notion on the map that has strangers in it. It only advises:
 * never disable a button because of it.
 */
export function SafetyNote() {
  return (
    <p className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900">
      🛟 This involves people you don’t know yet. We recommend meeting in a public place, and
      telling someone where you’re going.
    </p>
  );
}
