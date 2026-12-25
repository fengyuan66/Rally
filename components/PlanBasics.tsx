import { clockTime } from "@/lib/clock";

export interface PlanBasicsData {
  title: string;
  placeName: string;
  placeAddress?: string;
  lat: number;
  lng: number;
  startsAt?: number;
  endsAt?: number;
}

/** Opens a map in a new tab, without telling the map site it came from Rally. */
export function MapLink({ lat, lng }: { lat: number; lng: number }) {
  const spot = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  return (
    <a
      href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`}
      target="_blank"
      rel="noreferrer noopener"
      className="font-semibold text-blue-700 underline"
    >
      {spot} (open map)
    </a>
  );
}

/** Where someone is going and when. A copy, so it does not link into the room. */
export function PlanBasics({ plan }: { plan: PlanBasicsData }) {
  return (
    <div className="text-sm">
      <p className="font-semibold">{plan.title}</p>
      <p className="text-neutral-700">
        📍 {plan.placeName}
        {plan.placeAddress ? ` · ${plan.placeAddress}` : ""}
      </p>
      <p>
        <MapLink lat={plan.lat} lng={plan.lng} />
      </p>
      <p className="text-neutral-700">
        🕒{" "}
        {plan.startsAt === undefined
          ? "No start time set"
          : `${clockTime(plan.startsAt)}${plan.endsAt === undefined ? "" : ` to ${clockTime(plan.endsAt)}`}`}
      </p>
    </div>
  );
}
