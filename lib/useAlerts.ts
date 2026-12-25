"use client";

import { useCallback, useEffect, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

/**
 * Whether this browser or phone can show Rally's alerts.
 * - "home_screen": an iPhone or iPad, where it first has to be added there.
 * - "server_off": Rally has no keys to send any with.
 * - "blocked": the person said no before, and only they can undo that.
 */
export type AlertState =
  | "loading"
  | "unsupported"
  | "home_screen"
  | "server_off"
  | "blocked"
  | "off"
  | "on";

/** Who turned alerts on in this browser, so that nobody else inherits them. */
const OWNER_KEY = "rally-alerts-owner";

const supported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function isAppleMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  // An iPad calls itself a Mac, but no Mac has a touch screen.
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!supported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function keyBytes(publicKey: string): Uint8Array<ArrayBuffer> {
  const base64 = publicKey.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const used = subscription.options.applicationServerKey;
  if (!used) return true;
  const [a, b] = [new Uint8Array(used), keyBytes(publicKey)];
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** Needs permission already given. Makes a subscription, or returns the one there is. */
async function subscribeBrowser(publicKey: string): Promise<PushSubscription> {
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  if (existing && sameKey(existing, publicKey)) return existing;
  // Made with an older key, so Rally could no longer send to it.
  await existing?.unsubscribe();
  return await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
}

function forServer(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Incomplete push subscription");
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/** Alerts on this browser: the state, and turning them on or off. */
export function useAlerts() {
  const status = useQuery(api.push.status);
  const subscribe = useMutation(api.push.subscribe);
  const unsubscribe = useMutation(api.push.unsubscribe);
  const convex = useConvex();
  const [browser, setBrowser] = useState<{ endpoint: string | null } | null>(null);

  const refresh = useCallback(async () => {
    setBrowser({ endpoint: (await currentSubscription().catch(() => null))?.endpoint ?? null });
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("rally-alerts-changed", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("rally-alerts-changed", refresh);
    };
  }, [refresh]);
  // The server has to know this browser too, or nothing would ever arrive.
  const known = useQuery(api.push.isOn, browser?.endpoint ? { endpoint: browser.endpoint } : "skip");

  let state: AlertState = "loading";
  if (browser && status) {
    if (!supported()) state = isAppleMobile() ? "home_screen" : "unsupported";
    else if (!status.publicKey) state = "server_off";
    else if (Notification.permission === "denied") state = "blocked";
    else if (!browser.endpoint || Notification.permission !== "granted") state = "off";
    else if (known !== undefined) state = known ? "on" : "off";
  }

  /** Call straight from a tap: browsers only let a tap ask for permission. */
  const turnOn = useCallback(
    async (userId: string) => {
      const publicKey = status?.publicKey;
      if (!publicKey) return;
      try {
        if ((await Notification.requestPermission()) !== "granted") return;
        await subscribe(forServer(await subscribeBrowser(publicKey)));
        localStorage.setItem(OWNER_KEY, userId);
      } finally {
        window.dispatchEvent(new Event("rally-alerts-changed"));
      }
    },
    [status?.publicKey, subscribe],
  );

  const turnOff = useCallback(async () => {
    const subscription = await currentSubscription();
    if (subscription) {
      // The browser first: that alone is enough to stop them for certain.
      await subscription.unsubscribe();
      if (convex.connectionState().isWebSocketConnected) {
        await unsubscribe({ endpoint: subscription.endpoint });
      }
    }
    localStorage.removeItem(OWNER_KEY);
    window.dispatchEvent(new Event("rally-alerts-changed"));
  }, [convex, unsubscribe]);

  return { state, turnOn, turnOff, deviceCount: status?.deviceCount ?? 0 };
}

/**
 * Keeps this browser's alerts working without asking anything. Browsers replace
 * subscriptions now and then, and Rally's key can change. Runs once on each visit.
 */
export function useKeepAlertsFresh(userId: string | null) {
  const publicKey = useQuery(api.push.status, userId ? {} : "skip")?.publicKey;
  const subscribe = useMutation(api.push.subscribe);
  useEffect(() => {
    if (!userId || !publicKey || !supported() || Notification.permission !== "granted") return;
    void (async () => {
      const owner = localStorage.getItem(OWNER_KEY);
      if (owner === userId) {
        await subscribe(forServer(await subscribeBrowser(publicKey)));
      } else {
        // Someone else used this browser. Their alerts must not pop up here.
        await (await currentSubscription())?.unsubscribe();
        localStorage.removeItem(OWNER_KEY);
      }
      window.dispatchEvent(new Event("rally-alerts-changed"));
    })().catch(() => console.warn("Could not refresh alerts on this browser."));
  }, [userId, publicKey, subscribe]);
}
