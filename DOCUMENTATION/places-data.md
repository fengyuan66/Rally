# Places data: sources, import, refresh, expansion

**Status: phase 1 is built and Victoria is imported on the dev deployment**
(2026-12-19). Production and every other city are not. The rest of this document
is still a plan. Sub-document of [plan.md](plan.md) and [map.md](map.md).

### Running the import

```
npm run places:import -- --region victoria --dry-run   # writes .places/, changes nothing
npm run places:import -- --region victoria             # about a minute
```

It writes to whichever deployment the Convex CLI points at; `--prod` targets
production. Running it twice is safe: the second run writes nothing.

**First time on a deployment**, after pushing the code, run
`npx convex run placesImport:backfillTiles` before the import. Places cached
before this change have no map tile, so the map cannot see them until it runs.

| Piece | Where |
|---|---|
| Regions | [lib/placeRegions.ts](../lib/placeRegions.ts) |
| Which source categories we keep, and as what | [scripts/places/categories.ts](../scripts/places/categories.ts) |
| Cleaning, ranking, matching to existing rows | [scripts/places/transform.ts](../scripts/places/transform.ts) |
| Download, compare, upload | [scripts/places/import.ts](../scripts/places/import.ts) |
| Merge into `places` | [convex/placesImport.ts](../convex/placesImport.ts) |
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

## 1. Decision in short

1. **Overture Maps is the backbone.** One free monthly release supplies both
   halves: businesses and venues (`places` theme), and OpenStreetMap's parks,
   courts, playgrounds, washrooms and viewpoints (`base` theme).
2. **Government data improves specific things** Overture is weak on: liquor
   service hours, washroom hours, park amenities, schools, libraries.
3. **Import in bulk, outside Convex, once a month.** Live Overpass calls go
   away. Convex only receives rows that changed.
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
| OSM opening hours, from the [Geofabrik BC extract](https://download.geofabrik.de/north-america/canada/british-columbia.html) | Hours; 30% of our cached OSM places have them | ODbL | Rebuilt daily, 1.25 GB. Extraction not tested |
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
| Food, drink, shops, entertainment, gyms | Overture `places` | Liquor hours, OSM hours |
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
  -> merge in batches of about 500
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
| Remove `by_lat` and `by_category` (done); `placeFetches` and `ensureNearby` (phase 2) | Overpass path retired, along with its missing sign-in check. It already does nothing inside an imported region |

`rank` starts from confidence, number of agreeing sources and contact details.
Rally activity (Notions, check-ins) joins later.

**Keep existing links.** `notions`, `mapFeatures`, trip steps and votes store
`placeId`. Match the 2,704 existing rows to new ones and update them in place.
Never delete a row that something references.

### Cost

| | Estimate |
|---|---|
| Source data | $0 |
| Launch rows | About 45,000 (30,000 places + 15,000 outdoor and amenity) |
| Convex storage | About 110 MB, at roughly 600 bytes a row with three indexes |
| Convex free tier | [0.5 GB storage, 1 GB database I/O a month](https://www.convex.dev/pricing); then $0.22 per GB |
| Map read | 30-115 KB sent per new view in Victoria, for 150-460 places |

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

- **Expect churn.** In the latest release, in a box covering both regions, 18% of
  places changed, 19% were added and 2% were removed. Most is bookkeeping.
- **Missing does not mean closed.** Overture says removal can just mean a dropped
  source or a merge. Hide a place only after it is absent from two releases in a
  row, or is marked permanently closed.
- **Stop on surprises.** Abort if a region's total, or any major category, moves
  more than 15%. Keep the previous snapshot so we can roll back.
- **Do not skip months.** Overture deletes releases after about 60 days, so keep
  our own snapshots.

## 6. Expansion

A region is one config entry: name, bounding box, time zone and optional city
add-ons.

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
| **P2** | Metro Vancouver, monthly job, checks, retire Overpass | A second release imports with only changed rows uploaded |
| **P3** | Liquor hours, OSM hours, Data sources page (city-wide search shipped in P1) | The AI builder avoids places known to be closed |
| **P4** | Vancouver, Victoria, Saanich and Surrey extras; libraries | Each is a config entry plus a field map |
| **P5** | Next regions; transit; events | A new city opens with a config change only |

### Open decisions

- Is 0.7 the right confidence cut-off? Needs a hand check of about 100 places.
- Who reviews the ODbL reading before commercial launch?
- Do we show transit stops at all, given TransLink's commercial terms?
