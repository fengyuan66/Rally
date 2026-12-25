# Co-create Map (brief)

Source: `plan.md` §2 ("Map interface... CENTRAL COMPONENT"), §2 ("AI trip
planner... shows travel time and route on the map"), §3.3 ("robust
customisation"). This document is a sub-document of `plan.md`, the same way
`map.md` is — read `map.md` first for the base map stack this builds on.

**Status (2026-12-20):** CM1–CM4 and CM6 are built. CM5 (polish) is open and
waits on use in real rooms.

## 1. What this adds

Before this feature, a Notion room's map ([components/RallyMap.tsx](../components/RallyMap.tsx))
was read-only: it showed Notion pins, the walking route to the venue, and the
check-in geofence ring. This feature turns it into a **shared sandbox** members
of a Notion can draw on together, live, the same way they already co-edit a
vote or a trip-planner itinerary:

- **Pins.** A green start pin, a red end pin, and plain waypoint/custom dots.
- **Routes.** Two drawing modes:
  - **Freedraw** (hold Shift, drag) — a raw freehand line. Never snapped. For
    marking a rough area, a vibe, a "somewhere around here."
  - **Click-to-draw** (click to add a vertex, move to preview, click again to
    extend, double-click/Enter to finish) — snapped to the walkable road graph
    via the same routing provider that already powers the walk-to-venue line.
  - **Auto-route** — pick two existing pins, get a walking route between them
    for free, via one button.
- **Geotagging.** Trip Planner items and Vote options can optionally point at a
  location — either an existing map pin or a fresh place pick — so a member
  who doesn't know the area can jump straight to "where is this on the map."

**Design principle: sandbox, not scaffolding.** None of this is required. A
Notion with zero pins and zero routes works exactly as it does today. Every
piece — a pin, a route, a geotag — is optional and reversible, the same way an
empty trip-planner or an unused vote tab is fine.

## 2. Data model

Two new tables, both scoped by `notionId` like every other room tool
(`votes`, `tripItems`, `equipment`):

```ts
mapPins: defineTable({
  notionId: v.id("notions"),
  kind: v.union(
    v.literal("start"),
    v.literal("end"),
    v.literal("waypoint"),
    v.literal("custom"),
  ),
  label: v.optional(v.string()),
  lat: v.number(),
  lng: v.number(),
  placeId: v.optional(v.id("places")), // PlacePicker's PickedPlace pattern
  color: v.optional(v.string()),
  createdBy: v.id("users"),
  createdAt: v.number(),
}).index("by_notion", ["notionId"]),

mapRoutes: defineTable({
  notionId: v.id("notions"),
  mode: v.union(
    v.literal("freedraw"),   // raw, never snapped
    v.literal("drawn"),      // click-to-draw, snapped to roads
    v.literal("auto"),       // generated between two pins
  ),
  coordinates: v.array(v.object({ lat: v.number(), lng: v.number() })),
  startPinId: v.optional(v.id("mapPins")),
  endPinId: v.optional(v.id("mapPins")),
  distanceMeters: v.optional(v.number()),
  durationSeconds: v.optional(v.number()),
  label: v.optional(v.string()),
  color: v.optional(v.string()),
  createdBy: v.id("users"),
  createdAt: v.number(),
}).index("by_notion", ["notionId"]),
```

Geotagging is additive to two existing tables, following the
`notions.placeId` + denormalized-`lat/lng` precedent exactly:

```ts
// tripItems: add optional fields
lat: v.optional(v.number()),
lng: v.optional(v.number()),
placeId: v.optional(v.id("places")),
placeName: v.optional(v.string()),

// votes: add one optional array, parallel to `options` by index — keeps
// `voteBallots.optionIndex` semantics untouched, no restructuring into a
// real voteOptions table
optionGeotags: v.optional(v.array(v.optional(v.object({
  lat: v.number(),
  lng: v.number(),
  placeId: v.optional(v.id("places")),
  label: v.optional(v.string()),
}))))
```

The ENTER/EXIT points (CM6) are two more optional fields on `notions`, not a
new table — they name at most one `mapPins` row each, and absence means "the
Notion's own base point":

```ts
// notions: add two optional pin references
enterPinId: v.optional(v.id("mapPins")), // where the group gathers to start
exitPinId: v.optional(v.id("mapPins")),  // where people expect to be left after
// unset ⇒ the Notion's base point (lat/lng) is that role — the default for both
```

**Permissions.** Every mutation is gated with `requireMember(ctx, notionId)`
from `convex/identity.ts` — no owner/creator check. Any member can add, edit,
or delete any pin or route, matching the existing trust model of `votes`,
`tripItems`, and `equipment` (none of those restrict edits to their creator).

## 3. Rendering & interaction

Builds on `RallyMap.tsx`'s existing patterns rather than a new drawing
library:

- Pins render as `maplibregl.Marker`s, same as Notion pins today
  (`RallyMap.tsx` marker array, colored-by-type pattern), colored by `kind`.
- Routes render as GeoJSON `LineString` sources + `line` layers, one
  `renderX`-style function per route (or one FeatureCollection source with a
  `mode` property driving a `match` style expression: dashed for freedraw,
  solid for drawn/auto) — the same `source.setData()` convention `renderRoute`
  already uses for the walk-to-venue line.
- Freedraw capture: on `mousedown` + Shift, disable `map.dragPan`, accumulate
  `mousemove` points (throttled), finalize on `mouseup`.
- Click-to-draw capture: click adds a vertex, `mousemove` previews a line to
  the cursor, double-click/Enter finalizes — then the vertex list is sent to
  an extended `convex/walking.ts` action for road-snapping before the route is
  saved (loading state while snapping).
- Auto-route: pick two pins (click both, or select from the layer list), call
  the same walking-route action with those two coordinates, save the result
  with `mode: "auto"`.
- Snapping to pins: if a drawn/freedraw route's first or last vertex lands
  within ~15m of an existing pin, auto-link it as `startPinId`/`endPinId` —
  so moving that pin later has an obvious "this route starts there" relation,
  even though the route geometry itself doesn't move with it (no live
  re-snapping in phase 1 — see Open questions).

**Layout.** A new **left-side toolbar/panel** sits alongside the map inside
the room page's map `<section>` — distinct from the existing right `<aside>`
tab strip (chat/voting/trip-planner/etc., which is untouched). It holds:
- A tool selector: Select · Add Pin · Draw Route · Freedraw · Auto-route.
- A pin-kind picker (start/end/waypoint/custom) when "Add Pin" is active.
- A layer list: every pin/route in the room, each with a visibility toggle,
  a "who added it" label, and a delete button.

Reactivity is free: `mapPins`/`mapRoutes` are plain Convex tables read with
`useQuery`, so every member's map updates live the instant anyone adds,
edits, or deletes a feature — no extra plumbing, the same way a new chat
message or vote ballot already propagates.

## 4. Geotagging integration

- **Trip Planner.** Each item gets an optional "📍 Attach location" action —
  either pick a place (reusing `PlacePicker`) or click an existing map pin to
  link. Once every item in the itinerary (or a subset) has a location, the
  room map can render the itinerary as an ordered path — a "Palantir-style"
  sequence line connecting geotagged trip items in `order`, visually distinct
  (e.g. numbered stops) from user-drawn routes.
- **Voting.** Each option gets the same "📍 attach location" action, stored in
  `votes.optionGeotags[i]`. A "view on map" affordance next to an option pans
  the room map to that spot — the concrete fix for "a user who is not
  familiar with the locale" from the feature request.

## 5. Open questions / deferred

- **Live drawing presence** (seeing a teammate's cursor mid-freedraw) is
  deferred. `convex/_generated/ai/guidelines.md` recommends
  `@convex-dev/presence` for exactly this kind of ephemeral, multi-session
  state — add it if/when co-drawing at the same moment turns out to be common
  enough to matter, same "add it when it's needed" stance `plan.md` §6 takes
  on `@convex-dev/geospatial`.
- **Pin move ≠ live route re-snap.** If a pin linked to a route moves, the
  route geometry does not automatically redraw in phase 1. Revisit once real
  usage shows this matters.
- **Multi-waypoint road-snapping** depends on `convex/walking.ts`'s ORS
  integration accepting more than two coordinates in one request — needs a
  quick provider-capability check before Phase 2 starts (ORS's directions
  endpoint does support N waypoints already; the current code just hardcodes
  two).
- **Undo.** Not in phase 1. Deleting a feature is one click, which covers the
  common case; a client-side undo stack is a stretch goal.

## 6. Build order

Each phase should be independently shippable and demoable, in the spirit of
`plan.md` §6's milestone format ("done when").

### CM1 — Pins foundation ✅
Schema: `mapPins`. `convex/mapFeatures.ts`: `listPins`, `addPin`, `updatePin`,
`deletePin`, all `requireMember`-gated. Left toolbar with Select / Add Pin
tools + kind picker. `RallyMap.tsx` renders pins as colored markers. Layer
list shows pins with delete.

*Done when:* two members in the same room each drop a pin and both see all
pins live without a refresh.

### CM2 — Route drawing ✅
Schema: `mapRoutes`. Freedraw (shift-drag, raw) and click-to-draw (vertex
click, preview, finalize) tools. Extend `convex/walking.ts`'s
`getWalkingRoute` to accept an array of waypoints instead of exactly two, and
use it to snap click-drawn routes on finalize. Render routes as styled
line layers (dashed freedraw vs. solid drawn). Pin-proximity auto-link for
`startPinId`/`endPinId`.

*Done when:* a member can freedraw a shape and, separately, click out a
route that visibly snaps to real streets, and both save and sync live.

### CM3 — Auto-route ✅
"Auto-route between two pins" tool: select two pins, call the walking-route
action, save as `mode: "auto"`. Distance/ETA label on the route (reuse
`formatRouteLabel`'s pattern from `RallyMap.tsx`).

*Done when:* picking a start and end pin produces a walking route on the map
with distance and ETA, in one click.

### CM4 — Geotagging Trip Planner & Votes ✅
Schema: optional `lat`/`lng`/`placeId`/`placeName` on `tripItems`; optional
`optionGeotags` on `votes`. UI: "📍 Attach location" action on trip items and
vote options (reusing `PlacePicker` / map-pin-click). Itinerary path
rendering: geotagged trip items connected in `order` as a numbered sequence
line on the map. "View on map" affordance for geotagged vote options.

*Done when:* a trip-planner itinerary with geotagged stops draws as an
ordered path on the room map, and clicking a geotagged vote option pans the
map to it.

The path and "View on map" were finished on 2026-12-24. Linking a stop to an
existing map pin is still not built.

### CM5 — Polish ⬜
Per-creator color/attribution on features. Visibility toggles per
layer-list row. Revisit the deferred items in §5 based on real usage
(presence cursors, live pin/route re-linking, undo) — add only what usage
data justifies, per `plan.md` §6's "add it when it's needed" stance.

*Done when:* the feature has shipped to real rooms and this phase's scope is
re-evaluated against actual usage rather than speculation.

### CM6 — Movable location & ENTER/EXIT points ✅
Owner-only control over *where* the Notion is and *where the group starts and
ends*, distinct from the sandbox START/END pins.

- **Movable meeting place.** `notions.updateLocation` (owner-gated, mirrors
  `updateLobby`). The Notion's base point renders as a distinct larger marker
  on the room map, draggable by the owner (drag ⇒ becomes a "Dropped pin"), and
  a "Meeting place" editor in the owner's lobby settings (`InvitePanel`) reuses
  `PlacePicker` to set it by name — the same two routes the create flow offers.
- **ENTER / EXIT points.** `enterPinId` / `exitPinId` on `notions` (unset ⇒ the
  base point). `notions.setEnterPoint` / `setExitPoint` (owner-gated) take a
  pin id or `null` (= base). An ENTER point may not be a `kind:"end"` pin, nor
  an EXIT a `kind:"start"` pin. `mapFeatures.deletePin` clears any dangling
  reference back to base. The map draws a **green** halo on the ENTER point and
  a **red** halo on the EXIT point; a point that is both gets a split halo
  (green half / red half). Clicking any point opens a small menu — START pins
  offer *Set Enter Point*, END pins *Set Exit Point*, and the base plus
  waypoint/custom pins offer both; every real pin also offers *Delete Point*
  (the base can't be deleted).
- **Trail color.** The saved co-create routes darkened from sky-blue
  (`#38bdf8`) to `#1d4ed8` so a solid path no longer reads as a river.
- **Walking line targets the ENTER point.** `notions.get` now returns resolved
  `enterPoint`/`exitPoint` (the referenced pin's coordinates, or the base when
  unset), and both the discovery map and the room route the dotted "you → here"
  walking line to `enterPoint` rather than the base marker.
- **Discovery-map plan preview.** Tapping a Notion pin on the home map shows its
  sandbox plan — pins and drawn routes, via the membership-free
  `mapFeatures.previewFeatures` (private Notions reveal nothing to non-members)
  — and the camera fits the whole plan (base + pins + routes) into view. The
  point menu stays a room-only affordance: it never opens on the read-only
  preview.

*Done when:* the owner can move the meeting point by drag or by search, set
ENTER/EXIT points whose green/red halos update live for everyone, the walking
line leads to the ENTER point, and tapping a Notion previews its plan framed on
screen. ✅
