- Hide and Seek mode:

Opens a custom notion type and allows people to play Rally-native games like hide-and-seek. Get the browser/app location
- localmap-rendersaver (experiment, started 2026-12-20; Victoria is the test ground):

Draw the street map from our own copy of open OpenStreetMap data instead of MapTiler, so map traffic stops counting against MapTiler's 100,000-a-month limit and the map can look like Rally rather than a stock map. Details and measurements are in map.md, "Map tiles: limits and options".

  1. Look test (now): a Victoria map file (about 14 MB) in a Rally style, shown beside today's MapTiler map. Decides whether the rest is worth doing.
     Built 2026-12-20, not linked from the app: open /lab/localmap. Make the file with `npm run localmap:extract -- --region victoria` (scripts/localmap/extract.ts; it lands in public/localmap/, which git ignores). The look is lib/localmap/rallyStyle.ts, now matched by eye to MapTiler Streets (2026-12-20); MapTiler's own style file cannot be reused under its terms. Fonts still load from Protomaps' site.
  2. Hosting: publish one file per city on cheap storage, plus a low-detail world map for everywhere else.
  3. Freshness: a monthly job cuts our cities from Protomaps' daily world build and publishes them. The style is a separate file, so new data needs no redesign.
  4. Saving on the device: after the first visit, save the user's city in the background. Safari deletes it after 7 days without use unless Rally is on the home screen; a phone app can keep it until it updates.

  Not possible with MapTiler's map: its terms ban server copies and bulk downloads, and its self-hosted product is for internal apps only.
