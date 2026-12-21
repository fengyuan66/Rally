// Run with: npm run places:test
import assert from "node:assert/strict";
import { test } from "node:test";
import { closedDuring, formatWeek, openStateAt, parseOpeningHours } from "../../lib/openingHours.ts";
import { iconForOsmVenue } from "./categories.ts";
import {
  applyLiquorHours,
  licenceName,
  mergeOsmVenues,
  placesFromOverture,
  streetKey,
  type LiquorLicence,
  type OsmVenueRow,
  type OvertureRow,
} from "./transform.ts";

// UTC keeps these tests about the rules, not about a zone's offset (BC's own
// offset changes as it moves to permanent daylight time).
const TZ = "UTC";
/** 2026-12-21 is a Monday. */
const at = (isoLocal: string) => new Date(`${isoLocal}Z`);

test("opening hours: common forms", () => {
  const weekday = "Mo-Fr 08:00-17:00; Sa 10:00-14:00";
  assert.equal(openStateAt(weekday, at("2026-12-21T09:00:00"), TZ), "open");
  assert.equal(openStateAt(weekday, at("2026-12-21T18:00:00"), TZ), "closed");
  assert.equal(openStateAt(weekday, at("2026-12-26T12:00:00"), TZ), "open"); // Saturday
  assert.equal(openStateAt(weekday, at("2026-12-27T12:00:00"), TZ), "closed"); // Sunday, unlisted
  assert.equal(openStateAt("24/7", at("2026-12-21T03:00:00"), TZ), "open");
  assert.equal(openStateAt("11:30-21:00", at("2026-12-23T22:00:00"), TZ), "closed");
});

test("opening hours: lists, split shifts, extra rules and past midnight", () => {
  const lists = "Mo, We, Fr-Sa 10:00-18:00; Tu, Th 10:00-19:00";
  assert.equal(openStateAt(lists, at("2026-12-22T18:30:00"), TZ), "open"); // Tuesday
  assert.equal(openStateAt(lists, at("2026-12-21T18:30:00"), TZ), "closed"); // Monday
  const split = "Mo-Fr 11:30-14:30,16:30-20:30";
  assert.equal(openStateAt(split, at("2026-12-21T15:00:00"), TZ), "closed");
  assert.equal(openStateAt(split, at("2026-12-21T17:00:00"), TZ), "open");
  const extra = "Su-We 10:00-18:00, Th-Sa 10:00-20:00";
  assert.equal(openStateAt(extra, at("2026-12-24T19:00:00"), TZ), "open"); // Thursday
  const late = "Su-Th 11:00-24:00; Fr-Sa 11:00-01:00";
  assert.equal(openStateAt(late, at("2026-12-26T00:30:00"), TZ), "open"); // Saturday 00:30, Friday's late hour
  assert.equal(openStateAt(late, at("2026-12-22T00:30:00"), TZ), "closed"); // Tuesday 00:30
});

test("opening hours: a later rule replaces an earlier one on its days", () => {
  assert.equal(openStateAt("Mo-Su 09:00-17:00; Su off", at("2026-12-27T12:00:00"), TZ), "closed");
  assert.equal(openStateAt("Mo-Su 09:00-17:00; Su off", at("2026-12-26T12:00:00"), TZ), "open");
});

test("opening hours: holiday rules are skipped, odd forms say nothing", () => {
  assert.equal(openStateAt("Mo-Fr 07:00-16:00; PH off", at("2026-12-21T10:00:00"), TZ), "open");
  assert.equal(openStateAt("Mo-Sa 10:00-21:00; Dec 25 off", at("2026-12-21T22:00:00"), TZ), "closed");
  for (const odd of ["sunrise-sunset", "Mo-Fr 08:00+", '"by appointment"', "Mo-Fr 08:00-17:00 || unknown", "seasonal", "PH off"]) {
    assert.equal(parseOpeningHours(odd), null, odd);
    assert.equal(openStateAt(odd, at("2026-12-21T03:00:00"), TZ), null, odd);
  }
  assert.equal(openStateAt(undefined, at("2026-12-21T03:00:00"), TZ), null);
});

test("closedDuring looks at the start and the end of the window, never at unknowns", () => {
  const hours = "Mo-Su 11:00-21:00";
  assert.equal(closedDuring(hours, at("2026-12-21T20:30:00"), 60, TZ), true);
  assert.equal(closedDuring(hours, at("2026-12-21T19:00:00"), 60, TZ), false);
  assert.equal(closedDuring(undefined, at("2026-12-21T03:00:00"), 60, TZ), false);
});

test("formatWeek joins matching days and drops days without hours", () => {
  const same = { open: "11:00", close: "23:00" };
  const late = { open: "11:00", close: "01:00" };
  assert.equal(formatWeek([same, same, same, same, late, late, null]), "Mo-Th 11:00-23:00; Fr-Sa 11:00-01:00");
  assert.equal(formatWeek([null, null, null, null, null, null, null]), undefined);
  assert.equal(openStateAt("Mo-Th 11:00-23:00; Fr-Sa 11:00-01:00", at("2026-12-27T00:30:00"), TZ), "open");
});

function overture(id: string, name: string, lat: number, lng: number, street = "1 Main St"): OvertureRow {
  return {
    id,
    name,
    lat,
    lng,
    confidence: 0.95,
    status: "open",
    hierarchy: ["food_and_drink", "restaurant"],
    website: null,
    phone: null,
    socials: 0,
    street,
    locality: "Victoria",
    sources: ["meta"],
    license: null,
  };
}

const venue = (id: string, name: string, lat: number, lng: number, tags: Record<string, string> = {}): OsmVenueRow => ({
  id,
  lat,
  lng,
  tags: { name, amenity: "restaurant", ...tags },
});

test("OSM venues: a twin gives Overture its hours, the rest are added once", () => {
  const { places: base } = placesFromOverture(
    [overture("o1", "Caffe Fantastico", 48.43, -123.36), overture("o2", "Glo Restaurant & Lounge", 48.431, -123.37)],
    4,
  );
  const { places, venueIds, hoursFilled } = mergeOsmVenues(base, [
    venue("node/1", "Caffè Fantastico", 48.4302, -123.3601, { amenity: "cafe", opening_hours: "Mo-Su 07:00-17:00" }),
    venue("node/2", "Glo", 48.4311, -123.3701),
    venue("node/3", "Floyd's Diner", 48.44, -123.37, { opening_hours: "Mo-Su 08:00-15:00", cuisine: "breakfast" }),
    venue("way/4", "Floyd's Diner", 48.4401, -123.3701),
    venue("node/5", "Private Club", 48.45, -123.38, { access: "private" }),
    venue("node/6", "Hardware Store", 48.45, -123.38, { amenity: "", shop: "hardware" }),
    venue("node/7", "Old Spot - Closed", 48.45, -123.39),
  ]);
  assert.equal(hoursFilled, 1);
  assert.equal(places.find((p) => p.sourceId === "o1")?.openingHours, "Mo-Su 07:00-17:00");
  assert.notEqual(places.find((p) => p.sourceId === "o1")?.hash, base[0].hash);
  assert.deepEqual([...venueIds], ["node/3"]);
  const floyds = places.find((p) => p.sourceId === "node/3")!;
  assert.equal(floyds.source, "osm");
  assert.equal(floyds.license, "ODbL-1.0");
  assert.equal(floyds.icon, "brunch");
  assert.equal(floyds.openingHours, "Mo-Su 08:00-15:00");
});

test("OSM venue icons", () => {
  assert.equal(iconForOsmVenue({ amenity: "restaurant", cuisine: "pizza;italian" }), "pizza");
  assert.equal(iconForOsmVenue({ amenity: "pub" }), "pub");
  assert.equal(iconForOsmVenue({ leisure: "sports_centre", sport: "climbing" }), "climbing-gym");
  assert.equal(iconForOsmVenue({ amenity: "restaurant" }), undefined);
});

test("liquor hours go to the one place at that address with a shared name word", () => {
  assert.equal(streetKey("280 - 2950 DOUGLAS ST"), "2950 douglas");
  assert.equal(streetKey("2950 Douglas Street, Saanich"), "2950 douglas");
  assert.equal(streetKey("1-407 Alder Ave"), "407 alder");
  assert.equal(streetKey("#8 Pinkney Complex"), null);
  assert.equal(streetKey("123 East Hastings St"), "123 hastings");
  assert.equal(licenceName("Floyd's Diner (041870)"), "Floyd's Diner");
  assert.equal(licenceName("307038 Superflux {Cabana}"), "Superflux");

  const { places: base } = placesFromOverture(
    [
      overture("a", "Floyd's Diner", 48.44, -123.37, "123 Gorge Rd E"),
      overture("b", "Spoons Diner", 48.45, -123.37, "2915 Douglas St"),
      overture("c", "Other Diner", 48.45, -123.371, "2915 Douglas St"),
    ],
    4,
  );
  const week = Array(7).fill({ open: "09:00", close: "24:00" });
  const licences: LiquorLicence[] = [
    { name: "Floyd's Diner (041870)", street: "123 Gorge Road E", type: "Food Primary", week },
    { name: "Spoons Diner  (304439)", street: "2915 Douglas St.", type: "Food Primary", week },
  ];
  const { places, matched } = applyLiquorHours(base, licences);
  assert.equal(matched, 2);
  assert.equal(places.find((p) => p.sourceId === "a")?.liquorHours, "Mo-Su 09:00-24:00");
  assert.equal(places.find((p) => p.sourceId === "b")?.liquorHours, "Mo-Su 09:00-24:00");
  assert.equal(places.find((p) => p.sourceId === "c")?.liquorHours, undefined);
});
