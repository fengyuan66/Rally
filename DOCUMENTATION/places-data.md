# Places data: sources, import, refresh, expansion

**Status (2026-12-21): phases 1 to 3 are built, on the dev deployment only.**
Greater Victoria (8,991 places) and Metro Vancouver (30,202) are imported, and
live Overpass lookups are gone. Phase 3 (missing venues, opening hours, liquor
hours, Data sources page) and every kind of shop are imported for Victoria; Metro Vancouver gets it at
its next monthly import. Production has no places at all, and stays empty until
the dev data is right (see "Why places are missing"). The monthly job is on: its
first run on GitHub, started by hand, passed on 2026-12-19 (section 5). Phases
4 and 5 are still a plan. Sub-document of [plan.md](plan.md) and [map.md](map.md).

### Running the import

```
npm run places:import -- --region victoria --dry-run      # writes .places/, changes nothing
npm run places:import -- --region all                     # every region, one after another
npm run places:import -- --region victoria --rollback 2026-12-16.0
npm run places:test
```

Each run also downloads the Geofabrik BC extract (about 1.25 GB) into the
system temp folder, `rally-places`, outside the repository because it may sit
in a synced folder, and reuses it for 20 hours. Reading it takes about 15
seconds. It downloads BC's liquor licence list (7 MB) too.

Metro Vancouver takes one to three minutes. The import writes to whichever
deployment the Convex CLI points at; `--prod` targets production. If
`CONVEX_DEPLOY_KEY` is set, Convex ignores `--prod` and the key alone picks the
deployment, so the script refuses to start unless the two agree.

**Running it again is always safe.** An unchanged release writes nothing, and an
import that died is finished by rerunning it. It takes a lock, so a second import
is refused while one is running. If a run is killed outright, its lock expires
after 15 minutes. A region counts as covered only once every change is applied.

**First time on a deployment**, after pushing the code, run
`npx convex run placesImport:backfillTiles` before the import. Places cached
before this change have no map tile, so the map cannot see them until it runs.

| Piece | Where |
|---|---|
| Regions | [lib/placeRegions.ts](../lib/placeRegions.ts) |
| Which source categories we keep, and as what | [scripts/places/categories.ts](../scripts/places/categories.ts) |
| Cleaning, ranking, matching to existing rows | [scripts/places/transform.ts](../scripts/places/transform.ts) |
| Reading a release | [scripts/places/overture.ts](../scripts/places/overture.ts) |
| Compare, check, upload, roll back | [scripts/places/import.ts](../scripts/places/import.ts) |
| Tests for cleaning and comparing | [scripts/places/transform.test.ts](../scripts/places/transform.test.ts) |
| Monthly job | [.github/workflows/places-import.yml](../.github/workflows/places-import.yml) |
| Lock, merge into `places`, snapshots | [convex/placesImport.ts](../convex/placesImport.ts) |
| Map, picker and AI reads | [convex/places.ts](../convex/places.ts) |

### What phase 1 taught us

- **Victoria is 5,545 places**, up from 1,170 cached: 3,094 from Overture and the
  rest from OpenStreetMap. 984 existing rows were updated in place and 186 were
  retired because nothing in Overture matched them. Retired rows are hidden, not
  deleted, so old links still work.
- **Some real places were lost.** Most of those 186 are restaurants, cafes and
  bars that OpenStreetMap has and Overture lacks or files under another name.
- **Overture's `historic_site` is unusable.** Most of it is apartment buildings.
  Landmarks come from its castle, fort, lighthouse and monument types plus
  OpenStreetMap's named public art, so a few real sights (Malahat Skywalk) are missing.
- **Chains need a penalty.** They have the best-documented records, so ranking on
  data quality alone put every Starbucks above every local cafe.
- **Opening hours are frozen.** 271 rows kept the hours from the old cache.
  Nothing refreshes them until phase 3.

### What phase 2 taught us

- **A second release works.** Metro Vancouver was imported from Overture
  2026-11-18.0, then 2026-12-16.0. Of 30,202 places, 20,693 were unchanged and
  not uploaded. 9,509 were written (6,244 new, 3,265 changed) and 583 were marked
  missing. None retired, because that takes two absences. Replaying October to
  December for Victoria, without a deployment, retired 29 of the 49 places that
  November had dropped; the other 20 came back.
- **The 15% check tripped, for a real reason.** December has 23% more places in
  Metro Vancouver and 48% more restaurants, because Overture took in far more
  Foursquare-only records (food and drink: 2,074 to 5,884). Every one carries the
  same confidence, 0.77, so our 0.7 cut-off lets them all in. We checked, then
  used `--force`. Victoria's import was from the same release, so it has them too.
- **Those records are weak.** Where OpenStreetMap is well mapped, it also has
  13-17% of the recently updated Foursquare-only places, 4% of those not updated
  for a year, and 58% of places scored 0.9 or more. OpenStreetMap misses plenty of
  open places, so read this as a comparison, not an accuracy score. They rank low,
  but some are probably closed. See the open decisions in section 8.
- **880 of 1,127 old Vancouver rows were kept**, with their ids. 247 were retired:
  about 180 food and drink places, 49 sports spots (mostly numbered fields and
  shooting ranges) and a few others.
- **What counts as a chain depends on the city.** Four branches suits Victoria,
  but in Vancouver it demoted JJ Bean, Breka and Purebread. It is now a setting
  per region (Vancouver uses 10), covers gyms, and recognises "Subway Langara
  College" as a Subway.
- **Cities map drainage land as parks** ("44B - Detention Pond"). Those are
  dropped, and so are names ending in "- Closed".
- **A few oddities remain**, all mislabelled at the source: a chiropractor filed
  as a cinema, little free libraries, private career colleges as study spots.

### Our places against the map's own places (2026-12-20)

The icons on MapTiler's map come from OpenStreetMap, while most of our places
come from Overture. So the map can show a place that Rally cannot select, and
the other way round. Compared in about 4 km by 4 km of downtown Victoria, using
the OpenStreetMap places in Protomaps' 2026-12-20 build (the same data MapTiler
draws) and matching by similar name within 80 m:

| | Count |
|---|---|
| Named OpenStreetMap venues (food, drink, shops, culture, parks) | 1,029 |
| ...that we also have, at the same spot | 737 |
| ...that we have, but more than 80 m away | 27 |
| ...that we lack: mostly clothes shops, restaurants, beauty, convenience stores and supermarkets | 265 |
| Our places | 1,651 |
| ...with no OpenStreetMap match: 834 from Overture, mostly restaurants, sports, cafes and bars | 937 |

Real, well-known places are among the missing (Floyd's Diner, Save-On-Foods,
Fol Épi). Some Overture-only places look closed or mislabelled. Name matching
is rough, so treat the counts as a guide.

MapTiler's terms forbid extracting its map content, but there is no need:
the same OpenStreetMap data is free to download directly.

### Why places are missing, and the fix (diagnosed 2026-12-20, built 2026-12-21)

**Built, shops included.** Downtown Victoria now has 587 of the 588
named OpenStreetMap venues of the kinds Rally lists (food, drink, culture,
fitness, libraries, community centres), counted before shops joined later that day. The import adds the
OpenStreetMap venues Overture lacks: 395 in Greater Victoria, among them Belfry
Theatre, JBI Pub, the central library branch and Maize. Production stays empty
until dev is right (decided 2026-12-20).

**The rule (decided 2026-12-20): report what is there, like Google Maps.** A
place is listed because it exists, not because Rally thinks it suits a
hangout. Which places the AI builder *suggests* can still be narrower, but the
map and the place picker should not hide real places.

Checked against every named OpenStreetMap venue (food, drink, shops, culture,
fitness, parks) in downtown Victoria, about 4 km by 5.5 km, release
`2026-12-16.0`, matching by similar name within 150 m:

| Why it is missing | Venues | Mostly |
|---|---|---|
| Already in Rally | 450 | |
| **Overture has it, but our category list leaves it out** | 420 | 371 shops of every kind (clothes, grocery, beauty, hardware). Also venues Overture files under odd categories: Belfry Theatre as "theatrical production", JBI Pub and Swans as "resort", Colonial Cafe as "caterer" |
| **Not in Overture at all** | 344 | 156 shops, about 85 food and drink (59 restaurants, 14 cafes), the central library branch, community centres. The 57 parks here are probably a false alarm: parks come from the OpenStreetMap half, which this check did not read |
| Below the 0.7 confidence cut-off | 11 | Lowering the cut-off would not help |

So the cut-off is not the problem. Two things are:

1. **Our category list is too narrow** for the rule above. Most of the shops
   are already in the Overture file we download; the list in
   `scripts/places/categories.ts` dropped them. **Fixed 2026-12-21**: see
   "Shops" below.
2. **Overture misses real places**, about a quarter of downtown, including
   restaurants and cafes. **Fixed** by reading OpenStreetMap's venues from the
   Geofabrik BC extract ([scripts/places/osm.ts](../scripts/places/osm.ts)).
   [`mergeOsmVenues`](../scripts/places/transform.ts) matches each to an
   Overture place by similar name within 150 m. A match keeps Overture's record
   and takes OpenStreetMap's opening hours. A venue with no match becomes an
   `osm` row of its own. A venue Overture files under an odd category (Belfry
   Theatre) has no kept Overture twin, so it arrives this way too. The tags
   that count, and their icons, are `OSM_VENUE_TAGS` and `iconForOsmVenue` in
   [categories.ts](../scripts/places/categories.ts).

**Why an extract, not Overpass.** The first build read the Overpass API. On the
day, the main server answered 502 and two mirrors were broken, so an unattended
monthly job cannot rely on it. The extract is a plain file that Geofabrik
rebuilds daily for bulk use.

**Licence: needs a check before commercial launch.** Restaurants and other
venues now mix Overture and OpenStreetMap rows within one city. Section 3's
reading of the ODbL says this mix can oblige us to publish the merged venue
list under the ODbL. That is cheap (a monthly file), but get it reviewed (the
open decision in section 8). Opening hours from OpenStreetMap on Overture rows
were already in the plan and carry the same question.

The check script was a one-off and is not in the repo. To repeat it: OSM
venues in the box from `readOsmVenues`, then match them by name within 150 m
against `.places/victoria/<release>/places.jsonl` from a dry run.

### Shops (built 2026-12-21)

**Decided 2026-12-21: neutral, like Google Maps.** Every real shop is on the map
and in search, and nothing tells the AI builder to avoid any kind. Sometimes a
supermarket is the right place to go.

- **What is in.** Greater Victoria went from about 150 shops to 3,274, in two
  categories: `shop` (2,873) and `grocery` (401: supermarkets, convenience
  stores, butchers and other food shops). `grocery` is separate so the "food"
  mood can offer it.
- **What is out.** Services (hairdressers, car repair, laundries), which are not
  shops; Overture's `building_supply_store`, mostly contractors; its bare
  `shopping` label, mostly not shops; wreckers; and adult stores, in line with
  the adult venues already left out.
- **Icons.** Eight joined the pack (supermarket, convenience store, clothing,
  electronics, sporting goods, bike shop, florist, gift shop). Shops without
  their own (shoes, jewellery, pharmacies, hardware) show the shopping bag.
- **The AI builder.** The mood still picks the first 20 places. When the person
  also writes what they want, the nearest open place of every other kind is
  offered too, so "grocery run" works under any mood.
- **Fair ranking.** Shops are scored like everything else. Scores often tie, and
  the database put the newest row first, which favoured shops. A fixed fraction
  from the place's id now settles ties.
- **Seeing them all.** One downtown tile holds over 700 places, so a view of four
  tiles or fewer loads up to 1,500 instead of 500 (`convex/places.ts`). A busy
  downtown view is about 270 KB.
- **First import.** The count check skips shops while a region has no `grocery`
  rows, so Metro Vancouver's first import with shops is not blocked.

**If people say the map is cluttered.** Clutter was accepted on 2026-12-21. If
feedback says otherwise, organise the places rather than remove them. The first
idea is to group them by area: find neighbourhood or district boundaries
(Overture's `divisions` theme, OpenStreetMap, or city open data; none checked
yet) and show one marker per area until the user zooms in. Smaller steps to try
first: hide the dots of lower-ranked places at middle zooms, or add a filter by
kind.

### Opening hours and liquor hours (phase 3, built 2026-12-21)

- **Opening hours** come only from OpenStreetMap, in its `opening_hours`
  syntax, stored as written. [lib/openingHours.ts](../lib/openingHours.ts)
  reads the common forms (day ranges, split shifts, past midnight, 24/7, later
  rules overriding earlier ones). Anything else, including holiday and date
  rules, answers "don't know", never "closed". In Greater Victoria, 464
  Overture places got hours from a twin, and most added venues have their own.
- **The AI builder** ([convex/ai.ts](../convex/ai.ts)) leaves out a place whose
  hours say it is closed now or will be within 60 minutes. Places with unknown
  hours stay in.
- **The place card** shows "Open now" or "Closed now" before the hours, on the
  region's own clock (`timeZone` in [lib/placeRegions.ts](../lib/placeRegions.ts)).
- **Liquor service hours** come from BC's licence list
  ([scripts/places/liquor.ts](../scripts/places/liquor.ts)), are stored apart
  in `liquorHours`, and are labelled "Liquor service" on the card. They are
  the hours a place may serve, usually far longer than it opens, so nothing
  uses them to decide open or closed. The list has addresses but no
  coordinates: a licence goes to the place at the same street number and
  street whose name shares the most distinctive words, and to no place when
  two tie. 358 Victoria places matched.
- **Data sources page** at `/sources` ([app/sources/page.tsx](../app/sources/page.tsx)),
  linked from every place card. It sits behind sign-in like the rest of the app.

**Time zones.** The computer's time-zone data puts Vancouver on UTC−7 in
December 2026, in line with BC's move to permanent daylight time. Code always
asks for `America/Vancouver` rather than a fixed offset, so it follows
whatever the data says.

## 1. Decision in short

1. **Overture Maps is the backbone.** One free monthly release supplies both
   halves: businesses and venues (`places` theme), and OpenStreetMap's parks,
   courts, playgrounds, washrooms and viewpoints (`base` theme).
2. **Government data improves specific things** Overture is weak on: liquor
   service hours, washroom hours, park amenities, schools, libraries.
3. **Import in bulk, outside Convex, once a month.** There are no live lookups.
   Convex only receives rows that changed.
4. **A new city is a config entry**, not new code. City portals are optional
   extras on top of a baseline that already works anywhere.

### What the test showed

Overture release `2026-12-16.0`. "Relevant" means food, drink, arts,
entertainment, sports, recreation, historic sites, libraries, malls, markets and
similar, at confidence >= 0.7.

| | Greater Victoria | Metro Vancouver |
|---|---|---|
| All Overture places | 22,788 | 147,110 |
| **Relevant to Rally** | **4,154** | **25,734** |
| ...with address | 94% | 96% |
| ...with phone | 80% | 83% |
| ...with website | 69% | 67% |
| Likely duplicates (same name within 100 m) | 30 | 167 |

- Extracting both regions took 19 seconds, from Node with DuckDB.
- Today's dev cache has 2,704 places, with 56% address and 34% website coverage.
- Overture `places` has no fields for opening hours, ratings or photos. Those
  need other sources (section 2) or Rally's own users.

**Why both halves are needed.** Share of our cached Victoria OSM places that also
appear in Overture `places` (similar name, about 150 m):

| Strong in Overture `places` | Weak: take these from OSM |
|---|---|
| Ice cream 100%, bakery 96% | Parks 35% |
| Fast food 89%, cafe 88% | Libraries 27% |
| Restaurant 82%, bar 81% | Viewpoints 13% |
| | Sports spots 51% |

The OSM half holds, for both regions: 5,789 courts and pitches (1,319 tennis,
1,021 basketball, 596 soccer, 387 pickleball), 3,058 playgrounds, 3,037 parks,
1,487 washrooms, 994 drinking fountains, 700 viewpoints and 141 dog parks.
Only 364 of the 5,789 courts have names, so we name them from the park that
contains them ("Tennis court, Beacon Hill Park"). The current query requires a
name, so it drops nearly all of them.

## 2. Sources to pull from

"Tested" means the data or its API responded during this research. "Listed" means
only the catalogue entry was seen.

### Tier 1: launch with these

| Source | Gives us | Licence | Refresh | Access |
|---|---|---|---|---|
| [Overture `places`](https://docs.overturemaps.org/guides/places/) | Businesses, venues, contact details, stable IDs | CDLA-Permissive-2.0, Apache-2.0, CC0, set per record | Monthly | Parquet on S3, no key. Tested |
| Overture `base` (`land_use`, `infrastructure`, `land`) | OSM parks, courts, playgrounds, washrooms, fountains, viewpoints, beaches | [ODbL](https://docs.overturemaps.org/attribution/) | Monthly | Same release. Tested |
| [BC liquor-licensed establishments](https://www2.gov.bc.ca/gov/content/employment-business/business/liquor-regulation-licensing/liquor-licence-permits/liquor-resources-information/bc-liquor-licensed-establishment-locations) | 10,555 BC licences: type, **service hours by day**, capacity, patios | [OGL-BC](https://catalogue.data.gov.bc.ca/dataset/licensed-establishments-in-b-c) | "Regularly"; last 2026-12-16 | XLSX. Tested |

Liquor licences in the two regions include 3,396 food-primary (restaurants) and
677 liquor-primary (bars, clubs). The file has addresses but no coordinates, so
it must be matched to Overture by name and address. Its hours are *licensed
liquor service* hours, not opening hours. Label them that way.

### Tier 2: add next

| Source | Gives us | Licence | Notes |
|---|---|---|---|
| [City of Vancouver](https://opendata.vancouver.ca) | 645 park-facility records in 36 types, 162 washrooms **with hours**, 218 parks, 54 dog parks, 752 public art, 27 community centres | OGL-Vancouver | API, tested. Facilities join to parks by `parkid` |
| [City of Victoria](https://opendata.victoria.ca) | 175 parks with amenity flags, 42 courts, 42 fields, 112 fountains, 36 community gardens, washrooms, public art | [OGL-Victoria](https://opendata.victoria.ca/pages/open-data-licence), commercial use allowed | ArcGIS, tested |
| [District of Saanich](https://opendata-saanich.hub.arcgis.com) | 282 parks, 78 facilities, 1,968 trail segments | OGL-Saanich, commercial use allowed | ArcGIS, tested |
| [City of Surrey](https://opendata-surrey.hub.arcgis.com) | Outdoor recreation, sport fields, playgrounds, washrooms, dog areas, art, business directory | OGL-Surrey, commercial use allowed | ArcGIS, listed |
| OSM opening hours, from the [Geofabrik BC extract](https://download.geofabrik.de/north-america/canada/british-columbia.html) | Hours; 30% of our cached OSM places have them | ODbL | Rebuilt daily, 1.25 GB. In use since 2026-12-21 for venues and hours: about 15 s to read |
| [Wikidata](https://www.wikidata.org) / Wikimedia Commons | Landmark photos: 356 items with a photo in Victoria, 1,013 in Metro Vancouver | Wikidata CC0; **each photo has its own licence** | Query service, tested |
| [BC Transit](https://www.bctransit.com/open-data/) and [TransLink](https://www.translink.ca/about-us/doing-business-with-translink/app-developer-resources/gtfs/gtfs-data) GTFS | Stops and schedules | Custom, revocable, attribution | Downloads respond. TransLink may add terms or fees for commercial apps that charge users |

### Tier 3: boards, departments and other organizations

| Source | Gives us | Licence | Notes |
|---|---|---|---|
| [BC public libraries](https://catalogue.data.gov.bc.ca/dataset/bc-public-libraries-systems-branches-and-locations) | Library branches, all systems | OGL-BC | CSV. Fixes the 27% library gap |
| [BC K-12 schools](https://catalogue.data.gov.bc.ca/dataset/bc-schools-k-12-with-francophone-indicators) | Schools, all boards | OGL-BC | CSV, 2026. Use to label or exclude school grounds, not to suggest them |
| [BC post-secondary locations](https://catalogue.data.gov.bc.ca/dataset/locations-of-b-c-post-secondary-institutions) | Campuses | OGL-BC | CSV, XLSX |
| [BC Parks API](https://catalogue.data.gov.bc.ca/dataset/bc-parks-data-api-access) | Provincial parks, descriptions, advisories | OGL-BC | JSON, tested |
| [BC local and regional greenspaces](https://catalogue.data.gov.bc.ca/dataset/local-and-regional-greenspaces) | 9,682 parks across BC, including small municipalities | OGL-BC | Tested; sampled record dates from 2018 |
| [Metro Vancouver](https://open-data-portal-metrovancouver.hub.arcgis.com) | Regional park boundaries | OGL-Metro Vancouver | Listed |
| [Burnaby](https://data.burnaby.ca), [Coquitlam](https://data.coquitlam.ca), [Port Coquitlam](https://data-poco.hub.arcgis.com), [New Westminster](https://opendata.newwestcity.ca), [White Rock](https://data.whiterockcity.ca), [Maple Ridge](https://gis-mapleridge.opendata.arcgis.com) | Parks, trails, fountains, washrooms, facilities (varies) | Each city's OGL | Listed. Several layers are years old |
| [StatCan recreation and sport facilities](https://www.statcan.gc.ca/en/lode/databases) | About 249,000 facilities in Canada, v2.0, Sept 2026 | OGL-Canada | Best as a check on coverage, and for Canadian expansion |
| [UBC geospatial data](https://github.com/UBCGeodata/ubc-geospatial-opendata) | Campus locations | **Check licence** | Public repository |

### Check or ask first

| Source | Issue |
|---|---|
| Richmond, Port Moody, Delta, Esquimalt portals | No clear open licence text seen in the catalogue feed |
| District and City of North Vancouver, West Vancouver, Township of Langley, Langford, Oak Bay, Sidney | No usable catalogue feed found. Tier 1 still covers them |
| Capital Regional District parks | Get it from the [CRD's own page](https://www.crd.ca/node/4742). A `CRD_Parks` ArcGIS service that shows up in search sits among UVic training and student layers, so it may not be official |
| [BC farmers' markets](https://bcfarmersmarkettrail.com) | 145+ markets, but no open dataset found. Ask the association |
| Destination BC / tourism boards | No open listings dataset found. Ask |

### Do not use

| Source | Why |
|---|---|
| Google Places | Results shown on a map must be on a Google map, and [caching is restricted](https://developers.google.com/maps/documentation/places/web-service/policies) |
| Public Overpass servers | [Commercial app use is against the main server's policy](https://wiki.openstreetmap.org/wiki/Overpass_API), and it was overloaded in every test |
| Foursquare OS Places directly | Needs an account, and Overture already includes it: 44,889 of our places |
| Health inspection sites | No bulk download found; scraping is not a licence |
| BC datasets marked "Access Only" (recreation sites and trails, First Nation community locations) | Reuse needs written permission |
| Raw business-licence lists as places | Can contain individuals' names and home addresses. The city licences exclude personal information |
| Vancouver cultural spaces and farmers' market lists | Sampled records date from 2017 and 2016. Useful only as hints |

## 3. One owner per type of place

The main design rule, for both data quality and licensing: **each type of place
has one owning source per city.** Other sources may fill in missing fields, but
never create a second copy.

| Type | Owner | May be filled in by |
|---|---|---|
| Food, drink, shops, entertainment, gyms | Overture `places`, plus the OSM venues Overture lacks (since 2026-12-21; see the licence note in "Why places are missing") | Liquor hours, OSM hours |
| Parks, courts, fields, playgrounds, dog parks, viewpoints, beaches | OSM via Overture `base` | none |
| Washrooms, fountains | OSM; the city's own list where it is better (Vancouver) | none |
| Libraries, schools, campuses | BC government | Overture contact details |
| Transit stops | GTFS | none |

To use a city's parks instead of OSM's, replace that type for the **whole city**.

**Why this matters legally.** OSM's ODbL licence has a share-alike rule. OSM's
[collective database guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Collective_Database_Guideline_Guideline)
says share-alike is not triggered when a data type is all OSM or all non-OSM
within a region. Blending OSM parks with city parks could oblige us to publish
the blended dataset. This is our reading, not legal advice; get it checked before
commercial launch.

**Attribution.** Keep `source` and `license` on every row, and ship a "Data
sources" page: OpenStreetMap, Overture and its contributors, and each
"Contains information licensed under the Open Government Licence - ..." line.

## 4. Import

```
Overture release + government files
  -> extract by region bounding box       (Node + DuckDB, monthly job)
  -> filter and map to Rally categories
  -> dedupe, apply the ownership table, name unnamed courts
  -> compare with the last snapshot
  -> checks: stop if counts look wrong
  -> upload only changed rows to a Convex staging table
  -> merge in batches of 300
  -> save a snapshot
```

- **Where it runs:** a scheduled GitHub Action, or by hand. Not in a Convex
  action. Node fits the repo; DuckDB reads only the bounding box it needs.
- **Compare outside Convex.** Each row stores a hash of its imported values. The
  script reads those back and uploads only what differs, so an unchanged row costs
  one small read and no write.
- **Filters:** confidence >= 0.7 to start, not permanently closed, has a name
  (except courts, playgrounds and washrooms). Review a sample before tuning:
  0.8 would cut relevant places by about 38%.

### Changes to the `places` table

| Change | Why |
|---|---|
| `source` accepts more than `"osm"`; add `license` | Several sources, attribution |
| Stable key: Overture's GERS ID for `places`; the OSM id for `base` rows | Overture [only promises stable IDs for some themes](https://docs.overturemaps.org/gers/changelog/), and `base` is not one |
| `tile12` and `tile15` with a `rank`, each indexed together | Replaces the latitude scan. Zoomed out: top places per tile. Zoomed in: everything |
| Search index on name, filtered by region | City-wide search |
| `phone`, `status`, `release`, `missingRelease`, `hash`, `region` | Place card, closures, refresh |
| Removed `by_lat`, `by_category`, `placeFetches` and `ensureNearby` | The live Overpass path, which anyone could call without signing in. Outside the imported regions the map keeps its old rows, gets no new ones, and says so when it is empty |

`rank` starts from confidence, number of agreeing sources and contact details.
Rally activity (Notions, check-ins) joins later.

**Keep existing links.** `notions`, `mapFeatures`, trip steps and votes store
`placeId`. Match the 2,704 existing rows to new ones and update them in place.
Never delete a row that something references.

**Limits that shape the code.** A Convex array holds 8,192 values, and one query
reads at most 16 MiB or 32,000 documents. The script therefore reads a region
back in pages of 4,000 rows, one column of map tiles at a time.

### Cost

| | Estimate |
|---|---|
| Source data | $0 |
| Launch rows | About 45,000 (30,000 places + 15,000 outdoor and amenity) |
| Convex storage | About 110 MB, at roughly 600 bytes a row with three indexes |
| Convex free tier | [0.5 GB storage, 1 GB database I/O a month](https://www.convex.dev/pricing); then $0.22 per GB |
| Map read | 30-115 KB sent per new view in Victoria, for 150-460 places |

After phase 2 the dev deployment holds about 37,000 rows at roughly 475 bytes
each, before indexes. Every import, dry runs included, reads its region back:
about 15 MB for Metro Vancouver. A first import also writes every row and its
indexes, so avoid repeating one.

Convex counts each index as another copy of the table, so add indexes sparingly.
If map traffic outgrows this, publish the dots as static map tiles (PMTiles) from
a CDN and keep Convex for search, place cards and live activity.

## 5. Refresh

| What | When | How |
|---|---|---|
| Overture (both halves) | Monthly, a few days after release | Compare and upload changes |
| Liquor licences | Monthly, same job | Re-match by licence number |
| City, library, school data | Quarterly | Skip if the file's date is unchanged |
| OSM opening hours | Monthly | Same job |
| Transit | Monthly at first; TransLink posts weekly | Only once stops are shown |
| Closures reported by users | Immediately | Rally-owned field; imports never overwrite it |

### The monthly job

[places-import.yml](../.github/workflows/places-import.yml) runs on the 25th,
after Overture's third-Wednesday release, and can be started by hand from the
Actions tab. It imports every region in turn. If one fails, it still does the
rest, then fails the run.

**On since 2026-12-19, for dev.** It depends on:

1. A repository secret named `CONVEX_DEPLOY_KEY`. **The key decides which
   deployment is written to.** The workflow never passes `--prod`, so it accepts
   only a dev key. Moving it to production means a production key *and* adding
   `--prod` to the workflow, after deploying the code there.
2. Being on `master`: GitHub runs schedules only from the default branch. In a
   public repository it also switches them off after 60 days without activity.

When the 15% check stops it, find out why, then start it by hand with `force`.

**Rolling back.** After each import the script saves what it loaded (about 2 MB
for Metro Vancouver) in Convex file storage, and keeps the newest three per
region. `--rollback <release>` loads one again. They are not GitHub artifacts
because the repository is public, so anyone with a GitHub account could download
those. A rollback has been tested against unchanged data only.

### Rules

- **Expect churn.** In the latest release, in a box covering both regions, 18% of
  places changed, 19% were added and 2% were removed. Most is bookkeeping.
- **Missing does not mean closed.** Overture says removal can just mean a dropped
  source or a merge. Hide a place only after it is absent from two releases in a
  row, or is marked permanently closed.
- **Stop on surprises.** Abort if a region's total, or any major category, moves
  more than 15%. The first import of a region has nothing to compare with, so
  check its dry run by hand.
- **Do not skip months.** Overture deletes releases after about 60 days. Ours are
  the only copies after that.

## 6. Expansion

A region is one config entry: name, country, bounding box, and how many branches
make a chain there. City add-ons come later.

| Level | What it takes | Result |
|---|---|---|
| **A. Baseline** | Add a bounding box | Places, parks, courts, washrooms, search |
| **B. Province or state** | One adapter, reused by every city there | Liquor hours, schools, libraries |
| **C. City extras** | Map a portal's fields to our categories | Washroom hours, park amenities, events |

Level A is enough to open a city. Do C only where Rally has real users.

City portals mostly run on four systems, so four adapters go a long way:
**ArcGIS** (Victoria, Saanich, Surrey, Burnaby, Coquitlam and most of BC),
**Opendatasoft** (Vancouver), **CKAN** (BC, Toronto, Montreal) and **Socrata**
(Calgary, Edmonton).

| City | All places | Relevant |
|---|---|---|
| Toronto | 241,192 | 40,166 |
| Montreal | 155,420 | 25,308 |
| Seattle | 140,002 | 24,211 |
| Calgary | 70,472 | 10,363 |
| Ottawa | 58,220 | 9,596 |
| Edmonton | 59,531 | 9,072 |

These use a slightly narrower "relevant" filter than section 1. Adding all six
would bring us to roughly 0.5 GB, about the free storage limit.

**Suggested order:** Victoria, Metro Vancouver, the rest of BC (the provincial
sources already cover it), then Calgary and Edmonton, then Seattle or Toronto.
Let user demand override this.

## 7. Events come later, separately

Events expire, so they need their own table and a daily job.

- New Westminster's [Anvil Centre schedule](https://opendata.newwestcity.ca) updates daily.
- Maple Ridge publishes a community events layer; check that it is still current.
- Calgary and Montreal list event datasets.
- Ticketmaster allows [5,000 calls a day](https://developer.ticketmaster.com/support/faq/),
  but its [terms](https://developer.ticketmaster.com/support/terms-of-use/) limit
  caching and earning revenue from the API. Review before using.

## 8. Build order

| Phase | Work | Done when |
|---|---|---|
| **P1** ✅ dev | Import script, new schema, Victoria from Tier 1 Overture data | Map, picker and AI builder run on imported data; old `placeId` links work |
| **P2** ✅ dev | Metro Vancouver, monthly job (on, dev only), checks, Overpass retired | A second release imports with only changed rows uploaded |
| **P3** ✅ dev | OSM venues Overture lacks, OSM hours, liquor hours, Data sources page (city-wide search shipped in P1) | Downtown Victoria has every named OSM venue Rally lists; the AI builder avoids places known to be closed. Victoria imported 2026-12-21; Metro Vancouver at its next monthly import |
| **P4** | Vancouver, Victoria, Saanich and Surrey extras; libraries | Each is a config entry plus a field map |
| **P5** | Next regions; transit; events | A new city opens with a config change only |

### Open decisions

- Is 0.7 the right confidence cut-off? Needs a hand check of about 100 places.
  Start with the Foursquare-only ones: dropping those not updated for a year looks
  safe, and dropping all of them would cost some real places.
- Who reviews the ODbL reading before commercial launch? Since 2026-12-21 it
  also covers venues that mix OpenStreetMap and Overture rows in one city
  ("Why places are missing").
- Do we show transit stops at all, given TransLink's commercial terms?
