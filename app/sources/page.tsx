import Link from "next/link";

// The "Data sources" page that places-data.md section 3 asks for: who supplied
// the map, the places and the hours, and under which licence. Every place card
// on the map links here. Keep it in step with scripts/places and lib/placeRegions.

interface Source {
  name: string;
  href: string;
  gives: string;
  licence: string;
  licenceHref: string;
  credit: string;
}

const SOURCES: Source[] = [
  {
    name: "OpenStreetMap",
    href: "https://www.openstreetmap.org",
    gives:
      "Parks, courts, playgrounds, beaches, viewpoints, washrooms and drinking fountains; restaurants, cafes and venues the other sources lack; opening hours.",
    licence: "Open Database License (ODbL) 1.0",
    licenceHref: "https://www.openstreetmap.org/copyright",
    credit: "© OpenStreetMap contributors",
  },
  {
    name: "Overture Maps Foundation",
    href: "https://overturemaps.org",
    gives: "Most businesses and venues, with their addresses, phone numbers and websites.",
    licence: "CDLA Permissive 2.0, with some records under Apache 2.0 or CC0, as each record states",
    licenceHref: "https://docs.overturemaps.org/attribution/",
    credit: "Overture Maps Foundation and its contributors",
  },
  {
    name: "Government of British Columbia: liquor-licensed establishments",
    href: "https://catalogue.data.gov.bc.ca/dataset/licensed-establishments-in-b-c",
    gives: "Liquor service hours. These are the hours a place may serve alcohol, not its opening hours.",
    licence: "Open Government Licence – British Columbia",
    licenceHref: "https://www2.gov.bc.ca/gov/content/data/policy-standards/open-data/open-government-licence-bc",
    credit: "Contains information licensed under the Open Government Licence – British Columbia.",
  },
  {
    name: "MapTiler",
    href: "https://www.maptiler.com",
    gives: "The street map itself.",
    licence: "MapTiler terms; map data from OpenStreetMap",
    licenceHref: "https://www.maptiler.com/copyright/",
    credit: "© MapTiler © OpenStreetMap contributors",
  },
  {
    name: "openrouteservice",
    href: "https://openrouteservice.org",
    gives: "Walking routes and times.",
    licence: "openrouteservice terms; routing data from OpenStreetMap",
    licenceHref: "https://openrouteservice.org/terms-of-service/",
    credit: "© openrouteservice.org by HeiGIT · © OpenStreetMap contributors",
  },
];

export default function SourcesPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-neutral-800">
      <Link href="/" className="text-sm text-blue-700 underline">
        Back to the map
      </Link>
      <h1 className="mt-4 text-2xl font-semibold">Data sources</h1>
      <p className="mt-2 text-sm text-neutral-600">
        Rally&apos;s map and places come from open data. Places are refreshed once a month, so a place that has just
        opened, moved or closed may take a few weeks to show.
      </p>
      <ul className="mt-6 space-y-6">
        {SOURCES.map((source) => (
          <li key={source.name}>
            <h2 className="font-semibold">
              <a href={source.href} target="_blank" rel="noopener noreferrer" className="underline">
                {source.name}
              </a>
            </h2>
            <p className="mt-1 text-sm">{source.gives}</p>
            <p className="mt-1 text-sm text-neutral-600">
              Licence:{" "}
              <a href={source.licenceHref} target="_blank" rel="noopener noreferrer" className="underline">
                {source.licence}
              </a>
            </p>
            <p className="mt-1 text-xs text-neutral-500">{source.credit}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
