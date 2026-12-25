// Rally's service worker. It only shows alerts and opens the right page when one is
// tapped: it caches nothing, so it can never serve an old copy of the app.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    // Still show something: a browser may end alerts that arrive and show nothing.
  }
  event.waitUntil(
    self.registration.showNotification("Rally", {
      body: message.body || "You have something new in Rally.",
      tag: message.tag,
      icon: "/icon-192.png",
      data: { link: message.link || "/inbox" },
      // A safehand alert stays until someone deals with it, and buzzes for longer.
      requireInteraction: message.urgent === true,
      vibrate: message.urgent ? [400, 150, 400, 150, 800] : undefined,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.link, self.location.origin);
  // The link is always a path in Rally. Never follow one that leads elsewhere.
  const target = url.origin === self.location.origin ? url.href : self.location.origin;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        try {
          await client.focus();
          if (client.url !== target) await client.navigate(target);
          return;
        } catch {
          // That tab cannot be used. Try the next one, or open a new one.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
