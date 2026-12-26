# Map Architecture (brief)

Source: decisions made in planning chat, follows [plan.md](plan.md)'s web-first pivot.

## Platform
Web MVP first. Mobile (React Native) is a later phase.

## Stack
- **Map rendering:** MapLibre GL JS — free/open-source fork of Mapbox GL JS (same API, no per-load billing). Mapbox GL JS itself is the paid original (~50-60% cheaper than Google at volume, but still metered); Google Maps JS API is the fallback only if Places API integration outweighs styling/cost. Leaflet and OpenLayers are older 2D-only alternatives — skip, vector + custom styling matters more here than their maturity.
- **Point rendering at scale:** MapLibre's built-in clustering (Supercluster) is enough for the "hundreds of active users" scale of the MVP. deck.gl (WebGL layer on top of MapLibre/Mapbox, handles 100k+ points) is a later upgrade — not needed until user density is much higher.
- **Place data (photos, ratings, hours):** a monthly bulk import of Overture Maps and OpenStreetMap data into Convex (`convex/places.ts` reads it, `convex/placesImport.ts` loads it). It covers Victoria and Metro Vancouver, on the dev deployment only. There are no live lookups, so anywhere else the map shows only places cached before they were removed, or "none here yet". The data is free and keyless. It gives names, categories, addresses, phone numbers and websites, but no photos or ratings, and no opening hours beyond some old cached ones. Google Places is not a drop-in upgrade for those: its policy requires Places results shown on a map to be on a Google map, and it restricts caching. See [places-data.md](places-data.md).
- **Realtime sync (presence, Notion state):** Convex — reactive tables for statuses, Notions, and room state. "Who's active nearby" starts as a plain query (active-flag filter + bounding box) over a `statuses` table, not the `@convex-dev/presence` component — that component is a later upgrade once a bounding-box scan is measurably too slow. Same reasoning for `@convex-dev/geospatial` (also still beta): add it when it's needed, not by default. See [plan.md](plan.md) §6.
- **Routing/ETA:** openrouteservice foot-walking directions (`convex/walking.ts`). Results are cached in Convex (`walkingRoutes` table) keyed by the waypoint list quantized to a ~35m grid, with a 7-day TTL, so re-selecting a Notion (or several nearby users selecting the same one) reuses one provider call instead of re-billing per tap. Google Directions / Mapbox Directions stay the upgrade; only the fetch layer would change, not the cache.

## Map tiles: limits and options (checked 2026-12-20)

MapTiler bills Rally per tile, because we use MapLibre rather than MapTiler's own SDK. The free plan gives 100,000 requests a month, is for non-commercial use, and pauses the map when it runs out. The paid plan is $30 a month for 500,000, then $0.15 per 1,000.

Measured in the app's opening sequence at Victoria, before and after removing the opening fly-in:

| Tiles | Laptop (1440x900) | Phone (390x800) |
|---|---|---|
| Opening, flying in from the world view (old) | 125 | 59 |
| Opening, straight at the user (now) | 8 | 4 |
| Five pans and two zooms | 73 | 29 |

The map downloads nothing until the first location fix, a refusal, or 3 seconds (`startMap` in `components/RallyMap.tsx`). Keep it that way: animated zooms across many levels are the expensive thing.

- **Caching MapTiler's tiles:** only in each user's own browser or app. Its [terms](https://www.maptiler.com/cloud/terms/) prohibit server-side caches, bulk downloads, and export; a proxy needs their approval. Stadia Maps restricts proxying and bulk caching too.
- **Hosting our own:** allowed with OpenStreetMap-based data such as Protomaps. Street detail to zoom 15 is about 66 MB for Metro Vancouver and 14 MB for Victoria (added up from the 2026-12-20 world file's index, 140 GB in all). It is a static file, so it needs storage and a CDN, not a map server. The look has to be our own style or an openly licensed one, not a copy of MapTiler's.

### Own-map experiment: parked, kept (2026-12-20)

The look test is built and kept as it is: `/lab/localmap` (not linked from the app), the Rally style in `lib/localmap/rallyStyle.ts`, and `npm run localmap:extract -- --region victoria` (`scripts/localmap/extract.ts`) to make the Victoria file. Nothing in the live app depends on it, and MapTiler stays the map for now. The step-by-step plan is in [brainstorming_feature_lists.md](brainstorming_feature_lists.md) ("localmap-rendersaver").

Directions to pick up later:
- **When to come back to it.** When MapTiler use nears the free 100,000 a month, when Rally turns commercial (the free plan is non-commercial only), or when the map should look clearly like Rally.
- **Hosting.** One file per city on cheap storage behind a CDN, plus a low-detail world file for everywhere else. No map server needed.
- **Freshness.** A monthly job that cuts our cities from Protomaps' daily world build, alongside the monthly places import.
- **Offline and the phone app.** Save the user's city on the device after the first visit. This fits the React Native decision in plan.md §6.
- **Places on the same data.** The base map and our gap-filling places would then come from the same OpenStreetMap data, so what the map shows and what Rally can select would match.
- **Before switching.** Host the fonts ourselves (they load from Protomaps' site today), and add a dark style.

## Map elements (must support all three flows: CONNECT, DISCOVER, RALLY)
- Base layer (light/dark, branded style)
- Real places: a category icon per place from zoom 13 (the Rally place-icon pack in `public/place-icons`, chosen per category in `lib/places.ts`), with a small coloured dot left where icons would overlap. Every icon on the map is one of our places and can be tapped. The basemap's own place icons are hidden (`lib/placeIcons.ts`), since they come from a different list. Added 2026-12-20. A place can also carry a finer icon (pizza, karaoke, tennis...): the import picks it from the source's own type with the tables in `scripts/places/categories.ts`, and the map fetches only the icons the places in view need. Victoria has these since 2026-12-20 (3,110 of 5,545 places); Metro Vancouver gets them at its next import.
- Active-user presence layer, clustered
- Notion pins (public / private / business — distinct style per type)
- Radius selector overlay (circle, draggable)
- Mood/filter chip bar
- Notion preview panel (side panel on web, was bottom sheet on mobile concept) on pin click
- Route/ETA polyline
- "You are here" marker
- Room-active narrowed view after JOIN
- Check-in geofence ring — 150 m circle around the Notion's place, drawn once the user is a member. Decided in plan.md §5; the user checks in with one button and one location read, so the ring is a target to walk into, not a live tracker.

## Later phase (mobile)
react-native-maps + react-native-map-clustering + expo-location, once web MVP validates the core loop. See prior chat notes for full capability/limits breakdown of react-native-maps.

## To do: safer walking routes (noted 2026-12-25)

For the navigation rework, a session of its own. **Rally can send people through a forest.** Seen in northern
Coquitlam: the 4.5 km, 54-minute walk from Parkway Boulevard to Town Centre Park appears to cut through woods.

- **Cause:** `getWalkingRoute` in [convex/walking.ts](../convex/walking.ts) asks openrouteservice for the plain
  `foot-walking` route and sends no preferences. That may use trails and footpaths, at any hour, and nothing on
  the map says so.
- **Why it matters:** lobby robots never pick a trail or remote forest to meet at, but the way there has no such
  rule. It matters most after dark, for people meeting strangers, and for anyone under 18.
- **To decide:** prefer streets always, or only after dark? Warn about a trail, or offer both routes? Should
  Supervision and Safehand know the route?
- **To check first:** whether openrouteservice can avoid trails, or only say which parts of a route are trails.
- **Remember:** routes are kept for 7 days in `walkingRoutes`. Old ones must be dropped when the rules change.

## Open
- Mapbox vs MapLibre vs Google Maps JS — leaning Mapbox GL JS / MapLibre GL JS on cost (Mapbox ~50-60% cheaper than Google at volume; MapLibre is free). Places no longer forces the decision: place data is decoupled from the tile renderer.

## Prior art
Closest existing products to Rally's core loop (map-first, real-time, join-a-thing-happening-now):
- **MigoMap** — open map, see what's happening nearby, one-tap join + group chat. Closest match to CONNECT/DISCOVER flow.
- **Jamly** — "jams" (casual real-time hangouts), map-based discovery, no swiping.
- **Hangly, Let's Hang, Activity-Maps** — same category, smaller/newer.
- **Zenly** (shut down 2023, Snap) — proved the live-friend-map UX at scale (100M+ users) before getting killed for cost reasons; **Jagat** is the closest surviving clone. Worth studying for what NOT to over-invest in (constant location tracking was expensive and drained battery/trust).
- None of these combine AI-assembled groups (Rally's differentiator) with the live map — most are manual browse-and-join.
