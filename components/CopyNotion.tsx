"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { CreateNotion } from "@/components/CreateNotion";
import { LobbySheet } from "@/components/LobbySheet";
import { loadLobbyLocation } from "@/lib/lobbyLocation";
import { readLocation } from "@/lib/readLocation";

/** "Copy it" on an invite: the create form, filled in with the plan you were invited to. */
export function CopyNotion({
  inviteId,
  onClose,
}: {
  inviteId: Id<"notionInvites">;
  onClose: () => void;
}) {
  const router = useRouter();
  const draft = useQuery(api.copyNotion.draft, { inviteId });
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(loadLobbyLocation);

  // For the walking time and for finding another place. A copy can do without it.
  useEffect(() => {
    if (loadLobbyLocation()) return;
    let gone = false;
    readLocation().then(
      (here) => !gone && setLocation(here),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, []);

  return (
    <LobbySheet title="Make it your own" onClose={onClose}>
      {draft === undefined && <p className="text-sm text-neutral-500">Loading…</p>}
      {draft && draft.refusal !== null && <p className="text-sm text-red-600">{draft.refusal}</p>}
      {draft && draft.refusal === null && (
        <CreateNotion
          embedded
          location={location}
          copyOf={{ inviteId, ...draft }}
          submitLabel="Launch my copy"
          onCreated={(notionId) => router.push(`/notion/${notionId}`)}
        />
      )}
    </LobbySheet>
  );
}
