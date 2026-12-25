import Link from "next/link";
import { FriendsPanel } from "@/components/FriendsPanel";

/** The same panel as on the map, at an address notices can link to. */
export default function FriendsPage() {
  return (
    <main className="min-h-dvh bg-neutral-100 p-4">
      <div className="mx-auto max-w-md">
        <Link href="/" className="text-sm text-neutral-500">
          ← map
        </Link>
        <div className="mt-2">
          <FriendsPanel />
        </div>
      </div>
    </main>
  );
}
