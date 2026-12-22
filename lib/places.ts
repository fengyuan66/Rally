import type { MoodId } from "./moods";

// Place categories. scripts/places/categories.ts decides which source records
// become which of these (DOCUMENTATION/places-data.md).

export interface PlaceCategory {
  id: string;
  label: string;
  emoji: string;
  // Map marker: public/place-icons/day/<icon>.svg (night/ for a dark map),
  // from the Rally place-icon pack; its icons.json lists every icon. The pack
  // is finer than these categories (pizza, ramen...), but a place only keeps
  // its category, so each category borrows its broadest icon.
  icon: string;
  // Which mood chips this category is a sensible answer for. "surprise"
  // is deliberately absent everywhere — it means "all categories".
  moods: MoodId[];
  // A convenience, not a destination: on the map, but never suggested as
  // somewhere to meet.
  amenity?: boolean;
}

export const PLACE_CATEGORIES: PlaceCategory[] = [
  { id: "cafe", label: "cafe", emoji: "☕", icon: "cafe", moods: ["food", "productive"] },
  { id: "restaurant", label: "restaurant", emoji: "🍽️", icon: "restaurant", moods: ["food"] },
  { id: "fast_food", label: "quick bite", emoji: "🍟", icon: "quick-bite", moods: ["food"] },
  { id: "bakery", label: "bakery", emoji: "🥐", icon: "bakery", moods: ["food"] },
  { id: "ice_cream", label: "ice cream", emoji: "🍦", icon: "ice-cream", moods: ["food"] },
  { id: "bar", label: "bar", emoji: "🍻", icon: "bar", moods: ["food", "chaotic"] },
  { id: "market", label: "market", emoji: "🧺", icon: "market", moods: ["food", "chaotic"] },
  { id: "park", label: "park", emoji: "🌳", icon: "park", moods: ["active", "productive"] },
  { id: "sports", label: "sports spot", emoji: "🏀", icon: "basketball", moods: ["active"] },
  { id: "viewpoint", label: "viewpoint", emoji: "🌅", icon: "viewpoint", moods: ["active"] },
  { id: "games", label: "games", emoji: "🎳", icon: "bowling", moods: ["chaotic", "active"] },
  { id: "nightlife", label: "nightlife", emoji: "🎧", icon: "nightclub", moods: ["chaotic"] },
  { id: "cinema", label: "cinema", emoji: "🎬", icon: "cinema", moods: ["chaotic"] },
  { id: "library", label: "library", emoji: "📚", icon: "library", moods: ["productive"] },
  { id: "study", label: "study spot", emoji: "🧑‍💻", icon: "university", moods: ["productive"] },
  { id: "culture", label: "culture", emoji: "🖼️", icon: "art-gallery", moods: ["productive", "chaotic"] },
  { id: "landmark", label: "landmark", emoji: "🏛️", icon: "monument", moods: [] },
  { id: "beach", label: "beach", emoji: "🏖️", icon: "beach", moods: ["active"] },
  { id: "dog_park", label: "dog park", emoji: "🐕", icon: "dog-park", moods: ["active"] },
  { id: "playground", label: "playground", emoji: "🛝", icon: "playground", moods: [] },
  { id: "shop", label: "shop", emoji: "🛍️", icon: "mall", moods: ["chaotic"] },
  { id: "grocery", label: "grocery store", emoji: "🛒", icon: "supermarket", moods: ["food"] },
  { id: "venue", label: "event venue", emoji: "🎤", icon: "event-venue", moods: ["chaotic"] },
  { id: "community", label: "community centre", emoji: "🏘️", icon: "community-centre", moods: ["active", "productive"] },
  { id: "washroom", label: "washroom", emoji: "🚻", icon: "washroom", moods: [], amenity: true },
  { id: "drinking_water", label: "drinking water", emoji: "🚰", icon: "drinking-fountain", moods: [], amenity: true },
];

// Dot colors for the map's place layer, grouped by feel: warm for food,
// green for outdoors, violet for nightlife/games, blue for heads-down.
// Kept next to the categories so a new category can't ship without one.
export const PLACE_CATEGORY_COLORS: Record<string, string> = {
  cafe: "#b45309",
  restaurant: "#ea580c",
  fast_food: "#f59e0b",
  bakery: "#d97706",
  ice_cream: "#fb7185",
  bar: "#db2777",
  market: "#ca8a04",
  park: "#16a34a",
  sports: "#0d9488",
  viewpoint: "#059669",
  games: "#7c3aed",
  nightlife: "#a21caf",
  cinema: "#6366f1",
  library: "#2563eb",
  study: "#0ea5e9",
  culture: "#4f46e5",
  landmark: "#92400e",
  beach: "#eab308",
  dog_park: "#65a30d",
  playground: "#14b8a6",
  shop: "#e11d48",
  grocery: "#967107",
  venue: "#9333ea",
  community: "#0284c7",
  washroom: "#64748b",
  drinking_water: "#38bdf8",
};

export const PLACE_FALLBACK_COLOR = "#6b7280";

export function placeColor(categoryId: string): string {
  return PLACE_CATEGORY_COLORS[categoryId] ?? PLACE_FALLBACK_COLOR;
}

export const PLACE_CATEGORY_IDS = PLACE_CATEGORIES.map((c) => c.id);

export function categoryById(id: string): PlaceCategory | undefined {
  return PLACE_CATEGORIES.find((c) => c.id === id);
}

// "surprise" and any unrecognised mood mean "anywhere you could meet".
export function categoriesForMood(mood: string): PlaceCategory[] {
  const matched = PLACE_CATEGORIES.filter((c) => (c.moods as string[]).includes(mood));
  return matched.length > 0 ? matched : PLACE_CATEGORIES.filter((c) => !c.amenity);
}

export const DEFAULT_PLACE_DISPLAY_RADIUS_METERS = 25_000;
export const MAX_PLACE_DISPLAY_RADIUS_METERS = 25_000;
// Searching by name may reach across a whole metro area.
export const MAX_PLACE_SEARCH_RADIUS_METERS = 60_000;
