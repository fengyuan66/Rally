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

## Map elements (must support all three flows: CONNECT, DISCOVER, RALLY)
- Base layer (light/dark, branded style)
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

## Open
- Mapbox vs MapLibre vs Google Maps JS — leaning Mapbox GL JS / MapLibre GL JS on cost (Mapbox ~50-60% cheaper than Google at volume; MapLibre is free). Places no longer forces the decision: place data is decoupled from the tile renderer.

## Prior art
Closest existing products to Rally's core loop (map-first, real-time, join-a-thing-happening-now):
- **MigoMap** — open map, see what's happening nearby, one-tap join + group chat. Closest match to CONNECT/DISCOVER flow.
- **Jamly** — "jams" (casual real-time hangouts), map-based discovery, no swiping.
- **Hangly, Let's Hang, Activity-Maps** — same category, smaller/newer.
- **Zenly** (shut down 2023, Snap) — proved the live-friend-map UX at scale (100M+ users) before getting killed for cost reasons; **Jagat** is the closest surviving clone. Worth studying for what NOT to over-invest in (constant location tracking was expensive and drained battery/trust).
- None of these combine AI-assembled groups (Rally's differentiator) with the live map — most are manual browse-and-join.
