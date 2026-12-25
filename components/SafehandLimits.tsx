/** What a safehand cannot do. Shown before anyone relies on one. */
export function SafehandLimits() {
  return (
    <details className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <summary className="cursor-pointer font-semibold">
        A backup, not a rescue service. Know its limits.
      </summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Rally never calls emergency services. It only tells your contact.</li>
        <li>Rally’s server keeps the time, so it works even if your phone dies.</li>
        <li>
          Your contact may miss it: their phone can be off, silent or out of range. Tell someone your
          plan in person too.
        </li>
        <li>You need a connection to turn it on, add time or say you’re safe.</li>
        <li>
          Your last known location is from the last time you tapped, not where you are now.
        </li>
        <li>If Rally itself is down when time runs out, your contact is told late.</li>
      </ul>
    </details>
  );
}
