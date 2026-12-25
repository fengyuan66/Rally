"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useCurrentUser } from "@/lib/currentUser";
import { errorText } from "@/lib/errorText";
import { type AlertState, isAppleMobile, useAlerts } from "@/lib/useAlerts";

export const HOME_SCREEN_HELP =
  "On an iPhone or iPad, alerts only work once Rally is on your home screen. In Safari, tap Share, then “Add to Home Screen”. Open Rally from there and turn alerts on.";

const EXPLANATION: Record<AlertState, string> = {
  loading: "Checking…",
  unsupported: "This browser can’t show alerts. Try Chrome, Edge, Firefox or Safari.",
  home_screen: HOME_SCREEN_HELP,
  server_off: "Alerts are off for all of Rally right now. News still reaches your inbox here.",
  blocked:
    "You blocked alerts from Rally. To get them, allow notifications for this site in your browser’s settings.",
  off: "Off on this device. You’ll only see news when you open Rally.",
  on: "On for this device. Your lock screen never shows private details.",
};

/** How a test alert is getting on, in words. */
export function TestResult({ noticeId, name }: { noticeId: Id<"notifications">; name?: string }) {
  const state = useQuery(api.push.testResult, { noticeId });
  if (state === undefined || state === null) return null;
  const words = {
    waiting: "Sending the test…",
    sent: name
      ? `Sent. Rally can’t see whether it showed up, so ask ${name}.`
      : "Sent. It should show up within a few seconds. If it doesn’t, check that your device isn’t silencing alerts.",
    failed: "The test could not be delivered.",
    off: name ? `${name} has no alerts, so it only went to their inbox.` : "There was nowhere to send it.",
  };
  return (
    <p
      role="status"
      className={`mt-1 text-xs ${state === "failed" || state === "off" ? "font-medium text-red-700" : "text-neutral-600"}`}
    >
      {words[state]}
    </p>
  );
}

/** Phone and browser alerts for this device. Asks permission only on a tap. */
export function AlertsSettings() {
  const { userId } = useCurrentUser();
  const { state, turnOn, turnOff } = useAlerts();
  const testMine = useMutation(api.push.testMine);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testId, setTestId] = useState<Id<"notifications"> | null>(null);

  async function run(work: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setError(null);
    setTestId(null);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause, fallback));
    } finally {
      setBusy(false);
    }
  }

  const small = "rounded-lg px-3 py-1 text-sm font-semibold disabled:opacity-50";
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        Phone and browser alerts
      </p>
      <p className="mt-1 text-sm text-neutral-700">
        {state === "on" && "🔔 "}
        {EXPLANATION[state]}
      </p>
      {state === "on" && isAppleMobile() && (
        <p className="mt-1 text-xs text-neutral-500">
          Keep Rally on your home screen. Removing it stops the alerts.
        </p>
      )}
      <div className="mt-2 flex gap-2">
        {state === "off" && userId && (
          <button
            disabled={busy}
            onClick={() => run(() => turnOn(userId), "This browser wouldn’t turn alerts on. Try again.")}
            className={`${small} bg-blue-600 text-white`}
          >
            {busy ? "Turning on…" : "Turn on alerts"}
          </button>
        )}
        {state === "on" && (
          <>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => setTestId(await testMine({})), "The test couldn’t be sent.")
              }
              className={`${small} border border-neutral-300`}
            >
              Send me a test
            </button>
            <button
              disabled={busy}
              onClick={() => run(turnOff, "Couldn’t turn alerts off. Try again.")}
              className={`${small} border border-neutral-300 text-neutral-600`}
            >
              Turn off
            </button>
          </>
        )}
      </div>
      {testId && <TestResult noticeId={testId} />}
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
