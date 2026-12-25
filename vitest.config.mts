import { defineConfig } from "vitest/config";

// Tests for the Convex functions (convex/*.test.ts). The places tests use
// Node's own test runner; `npm test` runs both.
export default defineConfig({
  test: {
    environment: "edge-runtime",
    include: ["convex/**/*.test.ts"],
  },
});
