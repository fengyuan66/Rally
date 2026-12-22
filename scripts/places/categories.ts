// Maps Overture's category tree onto Rally's (lib/places.ts). The longest
// matching prefix wins; null means "left out". Anything
// unlisted is dropped, so a new upstream category can never appear by surprise.
//
// Parks, courts, playgrounds, beaches and viewpoints are dropped here on
// purpose: OpenStreetMap owns those types (places-data.md section 3).

const OVERTURE_CATEGORIES: Record<string, string | null> = {
  "food_and_drink": "restaurant",
  "food_and_drink/alcoholic_beverage_venue": "bar",
  "food_and_drink/alcoholic_beverage_venue/lounge/airport_lounge": null,
  "food_and_drink/casual_eatery/cafe": "cafe",
  "food_and_drink/casual_eatery/bakery": "bakery",
  "food_and_drink/casual_eatery/bagel_shop": "bakery",
  "food_and_drink/casual_eatery/candy_store": "ice_cream",
  "food_and_drink/casual_eatery/dessert_shop": "ice_cream",
  "food_and_drink/casual_eatery/dessert_shop/donut_shop": "bakery",
  "food_and_drink/casual_eatery/delicatessen": "fast_food",
  "food_and_drink/casual_eatery/fast_food_restaurant": "fast_food",
  "food_and_drink/casual_eatery/food_court": "fast_food",
  "food_and_drink/casual_eatery/food_truck_stand": "fast_food",
  "food_and_drink/casual_eatery/sandwich_shop": "fast_food",
  "food_and_drink/casual_eatery/gastropub": "bar",
  "food_and_drink/non_alcoholic_beverage_venue": "cafe",

  "arts_and_entertainment/amusement_attraction/amusement_park": "games",
  "arts_and_entertainment/animal_attraction": "culture",
  "arts_and_entertainment/arts_and_crafts_space/art_gallery": "culture",
  "arts_and_entertainment/arts_and_crafts_space/sculpture_park": "culture",
  "arts_and_entertainment/event_venue": "venue",
  "arts_and_entertainment/festival_venue": "venue",
  "arts_and_entertainment/gaming_venue/arcade": "games",
  "arts_and_entertainment/gaming_venue/escape_room": "games",
  "arts_and_entertainment/movie_theater": "cinema",
  "arts_and_entertainment/museum": "culture",
  "arts_and_entertainment/nightlife_venue": "nightlife",
  "arts_and_entertainment/nightlife_venue/adult_entertainment_venue": null,
  "arts_and_entertainment/performing_arts_venue": "venue",
  "arts_and_entertainment/performing_arts_venue/comedy_club": "nightlife",
  "arts_and_entertainment/performing_arts_venue/music_venue/choir": null,
  "arts_and_entertainment/performing_arts_venue/music_venue/karaoke_venue": "nightlife",
  "arts_and_entertainment/performing_arts_venue/theatre_venue": "cinema",
  "arts_and_entertainment/science_attraction": "culture",
  "arts_and_entertainment/stadium_arena": "venue",

  "cultural_and_historic/cultural_center": "culture",
  // Plain "historic_site" is mostly apartment buildings: people's homes, not
  // landmarks. Only the specific kinds beneath it can be trusted.
  "cultural_and_historic/historic_site/castle": "landmark",
  "cultural_and_historic/historic_site/fort": "landmark",
  "cultural_and_historic/historic_site/lighthouse": "landmark",
  "cultural_and_historic/memorial_site/monument": "landmark",
  "geographic_entities/built_feature/garden/botanical_garden": "culture",

  "community_and_government/social_or_community_service/community_center": "community",
  "education/library": "library",
  "education/place_of_learning/college_university": "study",
  "education/educational_facility/campus_building/student_union": "study",

  // Every real shop is listed, whatever it sells: Rally reports what is there
  // (places-data.md). Plain "shopping" stays out, since most of those records are
  // not shops, and so do the kinds that are mostly contractors or wreckers.
  "shopping/convenience_store": "grocery",
  "shopping/department_store": "shop",
  "shopping/discount_store": "shop",
  "shopping/superstore": "shop",
  "shopping/warehouse_club_store": "shop",
  "shopping/fashion_and_apparel_store": "shop",
  "shopping/food_and_beverage_store": "grocery",
  "shopping/food_and_beverage_store/beer_wine_spirits_store": "shop",
  "shopping/food_and_beverage_store/liquor_store": "shop",
  "shopping/food_and_beverage_store/tobacco_shop": "shop",
  "shopping/food_and_beverage_store/vitamin_and_supplement_store": "shop",
  "shopping/vehicle_dealer": "shop",
  "shopping/vehicle_dealer/auto_dealer/auto_leasing": null,
  "shopping/market": "market",
  "shopping/market/health_market": null,
  "shopping/second_hand_store/flea_market": "market",
  "shopping/second_hand_store": "shop",
  "shopping/second_hand_store/junkyard": null,
  "shopping/shopping_mall": "shop",
  "shopping/specialty_store": "shop",
  "shopping/specialty_store/adult_store": null,
  "shopping/specialty_store/hardware_home_and_garden_store/building_supply_store": null,
  "shopping/specialty_store/hardware_home_and_garden_store/building_supply_store/lumber_store": "shop",
  "shopping/specialty_store/books_music_and_video_store/newspaper_and_magazines_store": null,

  "sports_and_recreation/park/water_park": "games",
  "sports_and_recreation/recreational_equipment_rental": "sports",
  "sports_and_recreation/sport_or_fitness_facility": "sports",
  "sports_and_recreation/sport_or_fitness_facility/bowling_alley": "games",
  "sports_and_recreation/sport_or_fitness_facility/fitness_trainer": null,
  "sports_and_recreation/sport_or_fitness_facility/golf_instructor": null,
  "sports_and_recreation/sport_or_fitness_facility/indoor_playcenter": null,
  "sports_and_recreation/sport_or_fitness_facility/laser_tag": "games",
  "sports_and_recreation/sport_or_fitness_facility/miniature_golf_course": "games",
  "sports_and_recreation/sport_or_fitness_facility/paintball": "games",
  "sports_and_recreation/sport_or_fitness_facility/pool_billiards": "games",
  "sports_and_recreation/sport_or_fitness_facility/shooting_range": null,
  "sports_and_recreation/sport_or_fitness_facility/shooting_range/archery_range": "sports",
  "sports_and_recreation/sport_or_fitness_facility/skate_park": null,
  "sports_and_recreation/sport_or_fitness_facility/sport_court": null,
  "sports_and_recreation/sport_or_fitness_facility/sport_court/badminton_court": "sports",
  "sports_and_recreation/sport_or_fitness_facility/sport_field": null,
  "sports_and_recreation/sport_or_fitness_facility/sport_field/disc_golf_course": "sports",
  "sports_and_recreation/sport_or_fitness_facility/swimming_pool/swimming_instructor": null,
  "sports_and_recreation/sport_or_fitness_facility/water_sport/fishing": null,
  "sports_and_recreation/sport_or_recreation_club": "sports",
};

/** Top-level branches worth reading at all; the rest never reaches the script. */
export const OVERTURE_ROOTS = [...new Set(Object.keys(OVERTURE_CATEGORIES).map((path) => path.split("/")[0]))];

export function categoryForOverture(hierarchy: string[]): string | null {
  for (let depth = hierarchy.length; depth > 0; depth--) {
    const path = hierarchy.slice(0, depth).join("/");
    if (path in OVERTURE_CATEGORIES) return OVERTURE_CATEGORIES[path];
  }
  return null;
}

/** OSM classes (Overture `base` theme) and the Rally category each becomes. */
export const OSM_CLASSES: Record<string, string> = {
  park: "park",
  nature_reserve: "park",
  garden: "park",
  pitch: "sports",
  track: "sports",
  playground: "playground",
  dog_park: "dog_park",
  beach: "beach",
  viewpoint: "viewpoint",
  artwork: "landmark",
  toilets: "washroom",
  drinking_water: "drinking_water",
};

/**
 * OpenStreetMap venue tags (read directly, not through Overture) and the Rally
 * category each becomes. They fill places Overture lacks (places-data.md,
 * "Why places are missing"). Services that OpenStreetMap files under "shop"
 * (hairdressers, car repair, laundries, estate agents) are not shops.
 */
const osmShops = (category: string, kinds: string) =>
  Object.fromEntries(kinds.split(" ").map((kind) => [kind, category]));

export const OSM_VENUE_TAGS: Record<string, Record<string, string>> = {
  amenity: {
    restaurant: "restaurant",
    cafe: "cafe",
    fast_food: "fast_food",
    food_court: "fast_food",
    ice_cream: "ice_cream",
    bar: "bar",
    pub: "bar",
    biergarten: "bar",
    nightclub: "nightlife",
    karaoke_box: "nightlife",
    cinema: "cinema",
    theatre: "cinema",
    arts_centre: "culture",
    library: "library",
    community_centre: "community",
    marketplace: "market",
    events_venue: "venue",
  },
  shop: {
    bakery: "bakery",
    pastry: "bakery",
    confectionery: "ice_cream",
    ice_cream: "ice_cream",
    chocolate: "ice_cream",
    deli: "fast_food",
    ...osmShops(
      "grocery",
      "supermarket convenience grocery greengrocer butcher seafood cheese dairy farm food frozen_food health_food " +
        "spices tea coffee pasta general",
    ),
    ...osmShops(
      "shop",
      "alcohol wine beverages tobacco e-cigarette cannabis nutrition_supplements " +
        "mall department_store variety_store wholesale second_hand charity antiques pawnbroker " +
        "clothes shoes jewelry watches bag boutique fashion_accessories leather bridal baby_goods optician " +
        "books music video video_games games toys collector model musical_instrument art craft frame fabric sewing wool " +
        "stationery party gift florist " +
        "electronics computer mobile_phone hifi camera photo " +
        "bicycle sports outdoor skate scuba_diving fishing hunting surf ski golf " +
        "hardware doityourself paint houseware kitchen household_linen furniture bed carpet flooring lighting " +
        "interior_decoration window_blind appliance vacuum_cleaner garden_centre bathroom_furnishing " +
        "pet chemist cosmetics perfumery medical_supply hearing_aids herbalist " +
        "car motorcycle boat caravan car_parts tyres",
    ),
  },
  leisure: {
    fitness_centre: "sports",
    sports_centre: "sports",
    bowling_alley: "games",
    escape_game: "games",
    amusement_arcade: "games",
    miniature_golf: "games",
    water_park: "games",
    ice_rink: "sports",
  },
  tourism: {
    museum: "culture",
    gallery: "culture",
    zoo: "culture",
    aquarium: "culture",
    theme_park: "games",
  },
};

/** The first of these tags a venue carries decides its category. */
export const OSM_VENUE_KEYS = Object.keys(OSM_VENUE_TAGS);

export function categoryForOsmVenue(tags: Record<string, string>): string | null {
  for (const key of OSM_VENUE_KEYS) {
    const category = OSM_VENUE_TAGS[key][tags[key]];
    if (category) return category;
  }
  return null;
}

/** Cities map drainage land and utility strips as named parks. Nobody meets there. */
export const UTILITY_PARK = /(gree[nm]belts?|detention pond|utility row|right[ -]of[ -]way)$/i;

/** Some records say so in the name instead of in their status ("Subway - Closed"). */
export const CLOSED_NAME = /[-(]\s*(now |permanently )?closed\)?$/i;

/** Classes whose mapped names are noise ("Storehouse"), so we label them. */
export const IGNORED_NAMES = ["toilets", "drinking_water"];

type Label = [one: string, many: string];

/** Classes worth showing unnamed, and what to call them. */
export const UNNAMED_LABELS: Record<string, Label> = {
  pitch: ["Sports court", "Sports courts"],
  track: ["Running track", "Running tracks"],
  playground: ["Playground", "Playgrounds"],
  dog_park: ["Dog park", "Dog parks"],
  viewpoint: ["Viewpoint", "Viewpoints"],
  toilets: ["Washroom", "Washrooms"],
  drinking_water: ["Drinking fountain", "Drinking fountains"],
};

/** OSM `sport=*` values. A sport missing here falls back to "Sports court". */
export const SPORT_LABELS: Record<string, Label> = {
  tennis: ["Tennis court", "Tennis courts"],
  basketball: ["Basketball court", "Basketball courts"],
  pickleball: ["Pickleball court", "Pickleball courts"],
  soccer: ["Soccer field", "Soccer fields"],
  baseball: ["Baseball diamond", "Baseball diamonds"],
  softball: ["Softball diamond", "Softball diamonds"],
  beachvolleyball: ["Beach volleyball court", "Beach volleyball courts"],
  volleyball: ["Volleyball court", "Volleyball courts"],
  skateboard: ["Skate park", "Skate parks"],
  bowls: ["Lawn bowling green", "Lawn bowling greens"],
  cricket: ["Cricket pitch", "Cricket pitches"],
  rugby: ["Rugby field", "Rugby fields"],
  rugby_union: ["Rugby field", "Rugby fields"],
  field_hockey: ["Field hockey pitch", "Field hockey pitches"],
  hockey: ["Hockey court", "Hockey courts"],
  table_tennis: ["Table tennis table", "Table tennis tables"],
  lacrosse: ["Lacrosse box", "Lacrosse boxes"],
  badminton: ["Badminton court", "Badminton courts"],
  bmx: ["BMX track", "BMX tracks"],
  disc_golf: ["Disc golf course", "Disc golf courses"],
  american_football: ["Football field", "Football fields"],
  canadian_football: ["Football field", "Football fields"],
};

/** `sport=*` values that are not somewhere to bring a group. */
export const SKIPPED_SPORTS = new Set(["shooting", "four_square", "hopscotch", "equestrian"]);

// ---------------------------------------------------------------- Icons

// The finer map icon a place gets (public/place-icons; icons.json lists them).
// Keyed by single Overture taxonomy names, so the deepest name in a place's
// path that is listed here wins: ".../italian_restaurant/pizza_restaurant" is
// pizza. A place with no match uses its category's icon (lib/places.ts).
const OVERTURE_ICONS: Record<string, string> = {
  // Eat
  pizza_restaurant: "pizza",
  burger_restaurant: "burger",
  sushi_restaurant: "sushi",
  ramen_restaurant: "ramen",
  dumpling_restaurant: "dumplings",
  dim_sum_restaurant: "dumplings",
  mexican_restaurant: "tacos",
  taco_restaurant: "tacos",
  texmex_restaurant: "tacos",
  korean_restaurant: "korean-bbq",
  indian_restaurant: "indian",
  pakistani_restaurant: "indian",
  nepalese_restaurant: "indian",
  vietnamese_restaurant: "pho",
  thai_restaurant: "thai",
  breakfast_and_brunch_restaurant: "brunch",
  vegan_restaurant: "vegan",
  vegetarian_restaurant: "vegan",
  seafood_restaurant: "seafood",
  bagel_shop: "bagel",
  donut_shop: "donut",
  dessert_shop: "dessert",
  ice_cream_shop: "ice-cream",
  gelato_shop: "ice-cream",
  frozen_yogurt_shop: "ice-cream",
  candy_store: "candy",
  delicatessen: "deli",
  sandwich_shop: "sandwich",
  food_truck_stand: "food-truck",
  food_court: "food-court",
  fast_food_restaurant: "quick-bite",
  farmers_market: "farmers-market",
  flea_market: "flea-market",
  // Drink
  coffee_shop: "cafe",
  bubble_tea_shop: "bubble-tea",
  tea_room: "tea-house",
  smoothie_juice_bar: "juice",
  pub: "pub",
  gastropub: "gastropub",
  brewery: "brewery",
  cidery: "brewery",
  wine_bar: "wine-bar",
  winery: "wine-bar",
  cocktail_bar: "cocktail-bar",
  speakeasy: "cocktail-bar",
  tiki_bar: "cocktail-bar",
  whiskey_bar: "cocktail-bar",
  lounge: "cocktail-bar",
  // Night out
  dance_club: "nightclub",
  comedy_club: "comedy-club",
  karaoke_venue: "karaoke",
  music_venue: "live-music",
  theatre_venue: "theatre",
  opera_and_ballet: "theatre",
  performing_arts_venue: "theatre",
  // Play
  arcade: "arcade",
  escape_room: "escape-room",
  amusement_park: "amusement-park",
  water_park: "water-park",
  bowling_alley: "bowling",
  laser_tag: "laser-tag",
  miniature_golf_course: "mini-golf",
  paintball: "paintball",
  pool_billiards: "billiards",
  // Sport
  gym: "gym",
  boot_camp: "gym",
  boxing_class: "gym",
  cycling_class: "gym",
  yoga_studio: "yoga-dance",
  pilates_studio: "yoga-dance",
  dance_studio: "yoga-dance",
  rock_climbing_gym: "climbing-gym",
  rock_climbing_spot: "climbing-gym",
  swimming_pool: "swimming-pool",
  ice_skating_rink: "ice-rink",
  golf_course: "golf",
  golf_club: "golf",
  archery_range: "archery",
  disc_golf_course: "disc-golf",
  badminton_court: "badminton",
  recreational_equipment_rental: "gear-rental",
  paddleboarding_center: "gear-rental",
  // Culture
  museum: "museum",
  science_museum: "science-centre",
  science_attraction: "science-centre",
  art_gallery: "art-gallery",
  animal_attraction: "zoo-aquarium",
  sculpture_park: "sculpture-park",
  botanical_garden: "botanical-garden",
  cultural_center: "cultural-centre",
  monument: "monument",
  lighthouse: "lighthouse",
  castle: "castle",
  fort: "fort",
  stadium_arena: "stadium",
  festival_venue: "festival-grounds",
  event_venue: "event-venue",
  // Learn
  library: "library",
  college_university: "university",
  student_union: "student-union",
  community_center: "community-centre",
  // Shop. The rest (shoes, jewellery, pharmacies, hardware...) have no icon of
  // their own and use the category's shopping bag.
  shopping_mall: "mall",
  grocery_store: "supermarket",
  superstore: "supermarket",
  warehouse_club_store: "supermarket",
  convenience_store: "convenience-store",
  clothing_store: "clothing",
  fashion_boutique: "clothing",
  electronics_store: "electronics",
  sporting_goods_store: "sporting-goods",
  bike_store: "bike-shop",
  florist: "florist",
  flowers_and_gifts_store: "gift-shop",
  gift_shop: "gift-shop",
  souvenir_store: "gift-shop",
  arts_crafts_and_hobby_store: "craft-hobby",
  second_hand_store: "thrift-vintage",
  books_music_and_video_store: "books-records",
  video_game_store: "toys-games",
  toys_and_games_store: "toys-games",
  second_hand_clothing_store: "thrift-vintage",
};

export function iconForOverture(hierarchy: string[]): string | undefined {
  for (let depth = hierarchy.length - 1; depth >= 0; depth--) {
    const icon = OVERTURE_ICONS[hierarchy[depth]];
    if (icon) return icon;
  }
  return undefined;
}

const OSM_CLASS_ICONS: Record<string, string> = {
  nature_reserve: "nature-reserve",
  garden: "garden",
  artwork: "public-art",
  toilets: "washroom",
  drinking_water: "drinking-fountain",
};

/** OSM `sport=*` values (the first one listed) on courts and tracks. */
const OSM_SPORT_ICONS: Record<string, string> = {
  tennis: "tennis",
  pickleball: "pickleball",
  basketball: "basketball",
  volleyball: "volleyball",
  beachvolleyball: "beach-volleyball",
  badminton: "badminton",
  table_tennis: "table-tennis",
  soccer: "soccer",
  baseball: "baseball",
  softball: "baseball",
  american_football: "football",
  canadian_football: "football",
  rugby: "rugby",
  rugby_union: "rugby",
  cricket: "cricket",
  field_hockey: "field-hockey",
  hockey: "hockey-box",
  lacrosse: "hockey-box",
  skateboard: "skate-park",
  bmx: "bmx",
  cycling: "bmx",
  athletics: "running-track",
  running: "running-track",
  disc_golf: "disc-golf",
  bowls: "lawn-bowling",
  archery: "archery",
  golf: "golf",
};

export function iconForOsm(osmClass: string, sport: string | null): string | undefined {
  const first = (sport ?? "").split(";")[0].trim();
  if (osmClass === "pitch" || osmClass === "track") {
    return OSM_SPORT_ICONS[first] ?? (osmClass === "track" ? "running-track" : undefined);
  }
  return OSM_CLASS_ICONS[osmClass];
}

/** OSM venue tag values ("amenity=pub" is keyed "pub"). */
const OSM_VENUE_ICONS: Record<string, string> = {
  pub: "pub",
  biergarten: "brewery",
  nightclub: "nightclub",
  karaoke_box: "karaoke",
  theatre: "theatre",
  arts_centre: "cultural-centre",
  library: "library",
  community_centre: "community-centre",
  marketplace: "farmers-market",
  events_venue: "event-venue",
  food_court: "food-court",
  ice_cream: "ice-cream",
  confectionery: "candy",
  deli: "deli",
  books: "books-records",
  music: "books-records",
  video_games: "toys-games",
  games: "toys-games",
  toys: "toys-games",
  second_hand: "thrift-vintage",
  charity: "thrift-vintage",
  antiques: "thrift-vintage",
  mall: "mall",
  supermarket: "supermarket",
  grocery: "supermarket",
  convenience: "convenience-store",
  clothes: "clothing",
  boutique: "clothing",
  bridal: "clothing",
  electronics: "electronics",
  computer: "electronics",
  mobile_phone: "electronics",
  hifi: "electronics",
  camera: "electronics",
  sports: "sporting-goods",
  outdoor: "sporting-goods",
  skate: "sporting-goods",
  scuba_diving: "sporting-goods",
  fishing: "sporting-goods",
  hunting: "sporting-goods",
  surf: "sporting-goods",
  ski: "sporting-goods",
  golf: "sporting-goods",
  bicycle: "bike-shop",
  florist: "florist",
  gift: "gift-shop",
  chocolate: "candy",
  craft: "craft-hobby",
  fabric: "craft-hobby",
  sewing: "craft-hobby",
  wool: "craft-hobby",
  model: "craft-hobby",
  fitness_centre: "gym",
  bowling_alley: "bowling",
  escape_game: "escape-room",
  amusement_arcade: "arcade",
  miniature_golf: "mini-golf",
  water_park: "water-park",
  ice_rink: "ice-rink",
  museum: "museum",
  gallery: "art-gallery",
  zoo: "zoo-aquarium",
  aquarium: "zoo-aquarium",
  theme_park: "amusement-park",
};

/** OSM `cuisine=*` values (the first one listed) on places to eat and drink. */
const OSM_CUISINE_ICONS: Record<string, string> = {
  pizza: "pizza",
  burger: "burger",
  sushi: "sushi",
  ramen: "ramen",
  dumpling: "dumplings",
  dim_sum: "dumplings",
  mexican: "tacos",
  tex_mex: "tacos",
  korean: "korean-bbq",
  indian: "indian",
  nepalese: "indian",
  pakistani: "indian",
  vietnamese: "pho",
  thai: "thai",
  breakfast: "brunch",
  brunch: "brunch",
  vegan: "vegan",
  vegetarian: "vegan",
  seafood: "seafood",
  fish_and_chips: "seafood",
  sandwich: "sandwich",
  bagel: "bagel",
  donut: "donut",
  dessert: "dessert",
  ice_cream: "ice-cream",
  frozen_yogurt: "ice-cream",
  bubble_tea: "bubble-tea",
  coffee_shop: "cafe",
  tea: "tea-house",
  juice: "juice",
};

export function iconForOsmVenue(tags: Record<string, string>): string | undefined {
  const cuisine = (tags.cuisine ?? "").split(";")[0].trim().toLowerCase();
  if (tags.amenity && OSM_CUISINE_ICONS[cuisine]) return OSM_CUISINE_ICONS[cuisine];
  if (tags.leisure === "sports_centre" && tags.sport === "climbing") return "climbing-gym";
  if (tags.leisure === "sports_centre" && tags.sport === "swimming") return "swimming-pool";
  for (const key of OSM_VENUE_KEYS) {
    const icon = OSM_VENUE_ICONS[tags[key]];
    if (icon && OSM_VENUE_TAGS[key][tags[key]]) return icon;
  }
  return undefined;
}

/** Every icon these tables can give, for the test that the files exist. */
export const MAPPED_ICONS = new Set([
  ...Object.values(OVERTURE_ICONS),
  ...Object.values(OSM_CLASS_ICONS),
  ...Object.values(OSM_SPORT_ICONS),
  ...Object.values(OSM_VENUE_ICONS),
  ...Object.values(OSM_CUISINE_ICONS),
  "running-track",
  "climbing-gym",
  "swimming-pool",
]);
