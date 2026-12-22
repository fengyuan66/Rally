// Run with: npm run places:test
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { PLACE_CATEGORIES } from "../../lib/places.ts";
import { MAPPED_ICONS, categoryForOsmVenue, categoryForOverture, iconForOsmVenue, iconForOverture } from "./categories.ts";
import {
  comparePlaces,
  placesFromOsm,
  placesFromOverture,
  suspiciousShifts,
  type ExistingPlace,
  type OsmRow,
  type OvertureRow,
  type Place,
} from "./transform.ts";

const NOV = "2026-11-18.0";
const DEC = "2026-12-16.0";
const JAN = "2027-01-20.0";
const none = new Set<string>();

function overtureRow(id: string, name: string, over: Partial<OvertureRow> = {}): OvertureRow {
  return {
    id,
    name,
    lat: 49.28,
    lng: -123.12,
    confidence: 0.95,
    status: "open",
    hierarchy: ["food_and_drink", "casual_eatery", "cafe"],
    website: null,
    phone: null,
    socials: 0,
    street: "1 Main St",
    locality: "Vancouver",
    sources: ["meta"],
    license: null,
    ...over,
  };
}

function osmRow(id: string, over: Partial<OsmRow> = {}): OsmRow {
  return { record_id: id, class: "park", name: null, sport: null, lat: 49.28, lng: -123.12, hectares: 2, park: null, ...over };
}

/** The rows a deployment would hold after importing these places. */
function stored(places: Place[], over: Partial<ExistingPlace> = {}): ExistingPlace[] {
  return places.map((place) => ({ ...place, _id: `row-${place.sourceId}`, region: "test", ...over }));
}

const cafes = (...names: string[]) =>
  placesFromOverture(names.map((name, i) => overtureRow(name, name, { lat: 49.2 + i * 0.01 })), 10).places;

test("the same release again changes nothing", () => {
  const places = cafes("A", "B");
  const result = comparePlaces(stored(places), places, none, DEC);
  assert.deepEqual([result.changes, result.unchanged], [[], 2]);
});

test("a new release uploads only what differs, and updates rows in place", () => {
  const before = stored(cafes("A", "B"));
  const [a, b, c] = cafes("A", "B", "C");
  const moved = { ...b, hash: "different" };
  const { changes, unchanged } = comparePlaces(before, [a, moved, c], none, DEC);
  assert.equal(unchanged, 1);
  assert.deepEqual(changes, [
    { op: "upsert", existingId: "row-B", place: moved },
    { op: "upsert", existingId: undefined, place: c },
  ]);
});

test("a place is marked on its first absence and retired on the second", () => {
  const places = cafes("A");
  const gone = (rows: ExistingPlace[], release: string) => comparePlaces(rows, [], none, release).changes;
  assert.deepEqual(gone(stored(places), DEC), [{ op: "missing", existingId: "row-A" }]);
  const marked = stored(places, { missingRelease: DEC });
  assert.deepEqual(gone(marked, DEC), [], "rerunning one release is not a second absence");
  assert.deepEqual(gone(marked, JAN), [{ op: "retire", existingId: "row-A" }]);
  // Back again: written, which clears the mark.
  assert.equal(comparePlaces(marked, places, none, JAN).changes[0].op, "upsert");
});

test("a place marked permanently closed is retired at once", () => {
  const rows = [overtureRow("A", "A", { status: "permanently_closed" }), overtureRow("B", "Subway - Closed")];
  const { places, closedIds } = placesFromOverture(rows, 10);
  assert.deepEqual(places, []);
  const { changes } = comparePlaces(stored(cafes("A")), places, closedIds, DEC);
  assert.deepEqual(changes, [{ op: "retire", existingId: "row-A" }]);
  assert.ok(closedIds.has("B"));
});

test("an old cached row becomes the imported place and keeps its id", () => {
  const places = cafes("Breka Bakery & Cafe");
  const old: ExistingPlace[] = [
    { _id: "old", source: "osm", sourceId: "node/1", name: "Breka Bakery and Café", category: "cafe", lat: 49.2003, lng: -123.12 },
    { _id: "stale", source: "osm", sourceId: "node/2", name: "Long Gone Diner", category: "cafe", lat: 49.2, lng: -123.12 },
  ];
  const { changes, adopted } = comparePlaces(old, places, none, NOV);
  assert.equal(adopted, 1);
  assert.deepEqual(changes, [
    { op: "upsert", existingId: "old", place: places[0] },
    { op: "retire", existingId: "stale" },
  ]);
});

test("a chain ranks below a local place, including its renamed branches", () => {
  const at = (i: number) => ({ lat: 49.2 + i * 0.01 });
  const rows = [
    ...[0, 1, 2, 3].map((i) => overtureRow(`s${i}`, "Subway", at(i))),
    overtureRow("s4", "Subway Langara College", at(4)),
    overtureRow("local", "Subwayfarer Cafe", at(5)),
  ];
  const rank = (branches: number) =>
    Object.fromEntries(placesFromOverture(rows, branches).places.map((p) => [p.sourceId, Math.floor(p.rank)]));
  const strict = rank(4);
  assert.ok(strict.s0 < strict.local);
  assert.equal(strict.s4, strict.s0);
  // The same four branches are nothing special in a bigger city.
  assert.equal(rank(10).s0, strict.local);
});

test("drainage land is not a park, and courts are named after theirs", () => {
  const rows = [
    osmRow("w1@1", { name: "44B - Detention Pond" }),
    osmRow("w2@1", { name: "Eagle Mountain Hydro right of way" }),
    osmRow("w3@1", { name: "Latimer Pond Park" }),
    osmRow("w4@1", { class: "pitch", sport: "tennis", park: "Queen's Park" }),
  ];
  assert.deepEqual(placesFromOsm(rows).map((p) => p.name).sort(), ["Latimer Pond Park", "Tennis court, Queen's Park"]);
});

test("a jump of more than 15% is reported, measured against the last release", () => {
  const places = (count: number) => cafes(...Array.from({ length: count }, (_, i) => `Cafe ${i}`));
  const before = stored(places(200));
  assert.deepEqual(suspiciousShifts(before, places(220)), []);
  assert.equal(suspiciousShifts(before, places(240)).length, 2); // the total, and cafes
  assert.equal(suspiciousShifts([], places(0)).length, 1);
  // Places already missing from the last release are not counted as lost twice.
  const marked = before.map((row, i) => (i < 25 ? { ...row, missingRelease: NOV } : row));
  assert.deepEqual(suspiciousShifts(marked, places(172)), []);
});

test("a place gets the finest icon its source names, or none", () => {
  const [pizza, plain] = placesFromOverture(
    [
      overtureRow("a", "Pizzeria", {
        hierarchy: ["food_and_drink", "restaurant", "european_restaurant", "mediterranean_restaurant", "italian_restaurant", "pizza_restaurant"],
      }),
      overtureRow("b", "Bistro", { hierarchy: ["food_and_drink", "casual_eatery", "bistro"], lat: 49.3 }),
    ],
    10,
  ).places.sort((x, y) => x.sourceId.localeCompare(y.sourceId));
  assert.equal(pizza.icon, "pizza");
  assert.equal(plain.icon, undefined);
  const [court] = placesFromOsm([osmRow("w4@1", { class: "pitch", sport: "pickleball;tennis" })]);
  assert.equal(court.icon, "pickleball");
});

test("every icon the import or a category names is in the icon pack", () => {
  const icons = [...MAPPED_ICONS, ...PLACE_CATEGORIES.map((c) => c.icon)];
  const missing = icons.filter((icon) => !existsSync(`public/place-icons/day/${icon}.svg`));
  assert.deepEqual(missing, []);
});

test("every real shop is listed; services and mislabelled trades are not", () => {
  const overture = (path: string) => [categoryForOverture(path.split("/")), iconForOverture(path.split("/"))];
  assert.deepEqual(overture("shopping/food_and_beverage_store/grocery_store"), ["grocery", "supermarket"]);
  assert.deepEqual(overture("shopping/convenience_store"), ["grocery", "convenience-store"]);
  assert.deepEqual(overture("shopping/fashion_and_apparel_store/clothing_store/mens_clothing_store"), ["shop", "clothing"]);
  // No icon of its own: the category's shopping bag, not the clothing icon.
  assert.deepEqual(overture("shopping/fashion_and_apparel_store/shoe_store"), ["shop", undefined]);
  assert.deepEqual(overture("shopping/specialty_store/sporting_goods_store/bike_store"), ["shop", "bike-shop"]);
  for (const path of [
    "shopping",
    "shopping/second_hand_store/junkyard",
    "shopping/specialty_store/adult_store",
    "shopping/specialty_store/hardware_home_and_garden_store/building_supply_store",
  ]) {
    assert.equal(categoryForOverture(path.split("/")), null, path);
  }
  assert.equal(categoryForOsmVenue({ shop: "supermarket" }), "grocery");
  assert.equal(iconForOsmVenue({ shop: "bicycle" }), "bike-shop");
  assert.equal(categoryForOsmVenue({ shop: "hairdresser" }), null);
});

test("an OSM venue Overture has since picked up hands over its row", () => {
  const { places } = placesFromOverture(
    [overtureRow("new", "Corner Grocer", { hierarchy: ["shopping", "convenience_store"] })],
    4,
  );
  const old = { _id: "row1", source: "osm", sourceId: "node/1", name: "Corner Grocer", category: "shop", lat: places[0].lat, lng: places[0].lng, region: "victoria", hash: "x" };
  const { changes, adopted } = comparePlaces([old], places, none, DEC);
  assert.equal(adopted, 1);
  assert.deepEqual(changes.map((change) => [change.op, change.existingId]), [["upsert", "row1"]]);
});
