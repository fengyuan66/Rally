// Fallback venue fixtures for downtown Victoria and northern Coquitlam, BC. Real place data comes
// from the bulk import (convex/placesImport.ts); this list is what
// convex/seed.ts anchors its demo rows to.
// Other code refers to these by position, so add new ones at the end.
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
  // Northern Coquitlam, the main testing site.
  { name: "Town Centre Park Community Centre", lat: 49.28571, lng: -122.790573 },
  { name: "Basketball court, Town Centre Park", lat: 49.288329, lng: -122.78562 },
  { name: "Evergreen Cultural Centre", lat: 49.28522, lng: -122.790693 },
  { name: "Coquitlam Public Library, City Centre Branch", lat: 49.281029, lng: -122.792805 },
  { name: "Westwood Plateau Village", lat: 49.2963, lng: -122.803 },
  { name: "Burke Mountain Pioneer Park", lat: 49.29916, lng: -122.762338 },
  { name: "Ninja Bubble Tea", lat: 49.282561, lng: -122.796652 },
];
