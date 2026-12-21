"use client";

import dynamic from "next/dynamic";

// The localmap-rendersaver look test. Not linked from the app; open /lab/localmap.
// Needs public/localmap/victoria.pmtiles: npm run localmap:extract -- --region victoria
const LocalMapCompare = dynamic(() => import("@/components/LocalMapCompare"), { ssr: false });

export default function LocalMapLabPage() {
  return <LocalMapCompare />;
}
