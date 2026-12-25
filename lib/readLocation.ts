const GIVE_UP_AFTER_MS = 20_000;

/** One location, read right now because the person tapped something. Never watched. */
export async function readLocation(): Promise<{ lat: number; lng: number; at: number }> {
  if (!navigator.geolocation) throw new Error("This browser can’t share a location.");
  try {
    const { coords, timestamp } = await new Promise<GeolocationPosition>((resolve, reject) => {
      // The browser's own limit only starts once the person allows it, so a question
      // nobody answers would otherwise wait forever.
      window.setTimeout(reject, GIVE_UP_AFTER_MS);
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 15_000,
      });
    });
    return { lat: coords.latitude, lng: coords.longitude, at: Math.round(timestamp) };
  } catch {
    throw new Error("Rally couldn’t read your location. Check that you allow it, and try again.");
  }
}
