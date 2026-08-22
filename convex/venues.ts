// Fallback venue fixtures for downtown Victoria, BC. Real place data now
// comes from OpenStreetMap via convex/places.ts; this list is what
// convex/seed.ts anchors its demo rows to, and what convex/ai.ts falls back
// to when the places cache is empty (offline, or a brand-new deployment).
export const VENUES = [
  { name: "Inner Harbour", lat: 48.4247, lng: -123.3656 },
  { name: "Market Square", lat: 48.4296, lng: -123.3677 },
  { name: "Beacon Hill Park", lat: 48.414, lng: -123.3604 },
  { name: "Cook Street Village", lat: 48.4208, lng: -123.3534 },
  { name: "Fernwood Square", lat: 48.4283, lng: -123.3339 },
  { name: "Dallas Road Waterfront", lat: 48.4169, lng: -123.3713 },
  { name: "Chinatown Gate", lat: 48.4293, lng: -123.367 },
  { name: "Johnson Street Bridge", lat: 48.4295, lng: -123.3762 },
  { name: "Songhees Walkway", lat: 48.4253, lng: -123.3814 },
  { name: "Fisherman's Wharf", lat: 48.4245, lng: -123.3838 },
];
