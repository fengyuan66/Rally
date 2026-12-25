import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

/**
 * What someone outside a Notion may be shown of it: enough to know where the
 * person is going and when. Used by J5 for copies sent to a friend.
 */
export const planBasics = v.object({
  title: v.string(),
  placeName: v.string(),
  placeAddress: v.optional(v.string()),
  lat: v.number(),
  lng: v.number(),
  startsAt: v.optional(v.number()),
  endsAt: v.optional(v.number()),
});

export default defineSchema({
  // @convex-dev/auth's own tables (authSessions, authAccounts, …). `users` is
  // spread back out below so the auth identity and the Rally profile are one
  // row — every `v.id("users")` elsewhere in this schema keeps pointing at it.
  ...authTables,

  // authTables.users supplies name/email/image/…; the fields after the spread
  // are Rally's about-me profile (plan.md section 2). They are optional because
  // @convex-dev/auth inserts this row itself during sign-up, before any Rally
  // code runs — convex/auth.ts's `profile()` fills them in on the happy path.
  users: defineTable({
    ...authTables.users.validator.fields,
    blurb: v.optional(v.string()),
    avatarSeed: v.optional(v.string()),
    idVerified: v.optional(v.boolean()),
    // The ID check behind the public-Notion gate (plan.md 3.5). Absent until
    // the user starts one. Holds the provider's decision and its opaque
    // reference only — never the document fields the user typed in. See
    // convex/idCheckProvider.ts. `idVerified` above is the denormalized flag
    // convex/notions.ts reads, true only while status === "verified".
    idCheck: v.optional(
      v.object({
        status: v.union(v.literal("pending"), v.literal("verified"), v.literal("rejected")),
        provider: v.string(),
        reference: v.string(),
        documentType: v.union(
          v.literal("passport"),
          v.literal("drivers_license"),
          v.literal("national_id"),
        ),
        submittedAt: v.number(),
        decidedAt: v.optional(v.number()),
        rejectionReason: v.optional(v.string()),
      }),
    ),
    demoKey: v.optional(v.string()),

    // "YYYY-MM-DD". PRIVATE: only `users.me` may return it, and only to its
    // owner. Absent means treated as under 18 (lib/age.ts, convex/access.ts).
    birthDate: v.optional(v.string()),
    // May robots look at this person's past Rally activity? Absent means no. (J6, J7)
    allowPastActivity: v.optional(v.boolean()),
    // This row is a lobby robot, not a person. (J6)
    isRobot: v.optional(v.boolean()),
    // The secret in the personal friend link. Only its owner is ever given it.
    friendCode: v.optional(v.string()),
  })
    // Re-declared because overriding the table drops authTables' own indexes,
    // which the Password provider looks accounts up by.
    .index("email", ["email"])
    .index("phone", ["phone"])
    .index("by_friend_code", ["friendCode"])
    .index("by_is_robot", ["isRobot"])
    .index("by_demo_key", ["demoKey"]),

  // The "real-time market for human availability" from Daydream.md —
  // one active row per user who currently wants to do something.
  statuses: defineTable({
    userId: v.id("users"),
    mood: v.string(),
    freeText: v.string(),
    lat: v.number(),
    lng: v.number(),
    radiusMeters: v.number(),
    lastSeenAt: v.number(),
    active: v.boolean(),
    isDemo: v.optional(v.boolean()),

    // The raised hand (J3, J6). Rows from before the Lobby have none of these.
    // Read them through convex/access.ts, never directly: `openTo` and
    // `openToUserIds` must not be sent to anyone but the hand's owner.
    //
    // Absent means "anyone".
    openTo: v.optional(
      v.union(
        v.literal("anyone"),
        v.literal("friends"),
        v.literal("strangers"),
        v.literal("custom"),
      ),
    ),
    // Who may see this hand when `openTo` is "custom". Keep it to 100 people.
    openToUserIds: v.optional(v.array(v.id("users"))),
    when: v.optional(v.union(v.literal("now"), v.literal("tonight"), v.literal("weekend"))),
    // The hand is down after this moment. Absent means the older rule: down 30
    // minutes after `lastSeenAt`.
    expiresAt: v.optional(v.number()),
    // Everyone in a party has their own row carrying the same party.
    partyId: v.optional(v.id("parties")),
    // Set when saying yes to a plan took the hand down, so it can go back up if
    // that plan falls short of its minimum yeses.
    loweredByNotionId: v.optional(v.id("notions")),
  })
    .index("by_active_and_lat", ["active", "lat"])
    .index("by_user", ["userId"])
    .index("by_party", ["partyId"])
    .index("by_lowered_by_notion", ["loweredByNotionId"]),

  notions: defineTable({
    title: v.string(),
    blurb: v.string(),
    mood: v.string(),
    placeName: v.string(),
    lat: v.number(),
    lng: v.number(),
    leaveInMinutes: v.number(),
    walkMinutes: v.number(),
    type: v.union(v.literal("public"), v.literal("private"), v.literal("business")),
    origin: v.union(v.literal("ai"), v.literal("user")),
    state: v.union(v.literal("open"), v.literal("active"), v.literal("closed")),
    createdBy: v.id("users"),
    createdAt: v.number(),

    // The RALLY flow's lobby (plan.md 3.3, M4). Every field below is optional
    // because AI-made Notions, the demo seed, and every row written before the
    // RALLY flow shipped have none of them.

    // The planned start, epoch ms. `leaveInMinutes` above stays the number the
    // map card reads; this is the wall-clock time the owner actually picked.
    startsAt: v.optional(v.number()),
    // The planned end, epoch ms. When set, convex/notions.ts refuses a new join
    // after this time — the activity is over, so a late joiner is turned away.
    endsAt: v.optional(v.number()),
    // Maximum members including the owner. Absent means no cap.
    memberCap: v.optional(v.number()),
    // When true, a join from the open door (public discovery) becomes a request
    // the owner approves, not an immediate membership. An invite link or the
    // name-and-password door skips this: the owner already handed those out.
    requiresApproval: v.optional(v.boolean()),
    // A short note the owner shows every joiner — dress code, what to bring, the
    // one rule of the room. Length is bounded in convex/notions.ts.
    houseRules: v.optional(v.string()),

    // Set only on a Business / Sponsored Notion (plan.md 3.2, 3.3). Its presence
    // is what makes a Notion "business": convex/notions.ts refuses type
    // "business" without it, and refuses it on any other type. `provider` /
    // `reference` / `amountCents` are the payment record from the DOCUMENTED
    // STUB in convex/sponsorshipProvider.ts — no real charge is made yet.
    sponsor: v.optional(
      v.object({
        businessName: v.string(),
        provider: v.string(),
        reference: v.string(),
        amountCents: v.number(),
      }),
    ),
    // Set when the owner picked a real OSM place instead of dropping a pin.
    // The name/lat/lng above are copied from it, so the room still reads
    // correctly if the cached `places` row is later evicted.
    placeId: v.optional(v.id("places")),
    placeAddress: v.optional(v.string()),

    // ENTER / EXIT points (collabmap.md CM5). The ENTER point is where the
    // group plans to gather when the activity starts; the EXIT point is where
    // people expect to be left afterward. Each names a `mapPins` row, or is
    // absent — and ABSENT MEANS "the Notion's own base point" (lat/lng above),
    // which is the default for both. A pin referenced here is cleared back to
    // that default if it is ever deleted (see convex/mapFeatures.deletePin).
    // An enter point may never be a `kind:"end"` pin, nor an exit point a
    // `kind:"start"` pin — enforced in convex/notions.ts.
    enterPinId: v.optional(v.id("mapPins")),
    exitPinId: v.optional(v.id("mapPins")),

    // The shareable invite link's secret. Never returned to a non-member.
    inviteCode: v.optional(v.string()),
    // `normalizeJoinName(title)` — the lookup key for the name-and-password
    // join in plan.md 3.3. Not unique: two groups may pick the same name, so
    // the password decides which room the joiner lands in.
    joinKey: v.optional(v.string()),
    // Salted, iterated digest of the room password. See convex/joinSecret.ts.
    // The password itself is never stored and never leaves the mutation.
    joinPassword: v.optional(v.object({ salt: v.string(), hash: v.string() })),

    // Minimum yeses (J3, J6). `minYeses` counts everyone in, the owner included.
    // If the plan has fewer than that at `answerBy` (epoch ms), it fell through.
    // `planState` is absent on a plan with no minimum.
    minYeses: v.optional(v.number()),
    // It fell through because its owner ended it before it started.
    calledOff: v.optional(v.boolean()),
    answerBy: v.optional(v.number()),
    planState: v.optional(
      v.union(v.literal("gathering"), v.literal("confirmed"), v.literal("fell_through")),
    ),
    // A lobby robot made this plan and nobody has said yes yet (J6). Until then it
    // has no members and `createdBy` is the robot's row. The first person to say
    // yes becomes the owner, and this is cleared (convex/membership.ts).
    awaitingOwner: v.optional(v.boolean()),
    // The Notion this one was copied from (J7). Never sent to clients.
    copiedFromId: v.optional(v.id("notions")),

    demoKey: v.optional(v.string()),
  })
    .index("by_plan_state_and_answer_by", ["planState", "answerBy"])
    .index("by_state_and_lat", ["state", "lat"])
    .index("by_created_by_and_state", ["createdBy", "state"])
    .index("by_invite_code", ["inviteCode"])
    .index("by_join_key", ["joinKey"])
    .index("by_demo_key", ["demoKey"]),

  // Real-world places. Somebody else's data, not a source of truth. They come
  // from the monthly bulk import (convex/placesImport.ts, see
  // DOCUMENTATION/places-data.md). Rows without a `region` are older: a live
  // OpenStreetMap fetch cached them before it was retired. Rows are never
  // deleted, because notions, pins, trip steps and votes point at them; a place
  // that goes away is marked `retired` and loses its tiles, so no map read sees it.
  places: defineTable({
    source: v.union(v.literal("osm"), v.literal("overture")),
    // OSM: "node/12345" (ids are only unique per element type). Overture: the
    // place's stable GERS id.
    sourceId: v.string(),
    name: v.string(),
    category: v.string(),
    // A finer map icon than the category's (public/place-icons), set by the
    // import from the source's own type, e.g. pizza or tennis.
    icon: v.optional(v.string()),
    lat: v.number(),
    lng: v.number(),
    address: v.optional(v.string()),
    website: v.optional(v.string()),
    // OpenStreetMap `opening_hours` syntax, always from OpenStreetMap, even on
    // an Overture place. lib/openingHours.ts reads it.
    openingHours: v.optional(v.string()),
    // Hours the place may serve alcohol, from BC's liquor licence list, in the
    // same syntax. Not opening hours: show them labelled as liquor service.
    liquorHours: v.optional(v.string()),
    phone: v.optional(v.string()),
    refreshedAt: v.number(),
    // Licence of the source record, e.g. "ODbL-1.0". Needed for attribution.
    license: v.optional(v.string()),
    // lib/placeTiles.ts keys. Absent on a retired row.
    tile12: v.optional(v.string()),
    tile15: v.optional(v.string()),
    // 0-100: which places a crowded view shows first.
    rank: v.optional(v.number()),
    // The fields below belong to the bulk import. `region` is a
    // lib/placeRegions.ts id; `hash` fingerprints the imported values so an
    // unchanged row is never rewritten; `missingRelease` is the first release
    // the place was absent from (it retires on the second).
    region: v.optional(v.string()),
    release: v.optional(v.string()),
    hash: v.optional(v.string()),
    missingRelease: v.optional(v.string()),
    status: v.optional(v.literal("retired")),
  })
    .index("by_source_and_source_id", ["source", "sourceId"])
    .index("by_tile12_and_rank", ["tile12", "rank"])
    .index("by_tile15_and_rank", ["tile15", "rank"])
    .searchIndex("search_name", { searchField: "name", filterFields: ["region"] }),

  // Changes waiting to be merged by convex/placesImport.ts. The import script
  // replaces this table's contents; the merge empties it again. `importId` ties
  // each row to its import, so leftovers from a crashed one are never applied.
  placesStaging: defineTable({
    importId: v.string(),
    op: v.union(v.literal("upsert"), v.literal("missing"), v.literal("retire")),
    // The row to update in place. Absent for a place we have not seen.
    existingId: v.optional(v.id("places")),
    // Set when op is "upsert".
    place: v.optional(
      v.object({
        source: v.union(v.literal("osm"), v.literal("overture")),
        sourceId: v.string(),
        name: v.string(),
        category: v.string(),
        icon: v.optional(v.string()),
        lat: v.number(),
        lng: v.number(),
        address: v.optional(v.string()),
        website: v.optional(v.string()),
        phone: v.optional(v.string()),
        openingHours: v.optional(v.string()),
        liquorHours: v.optional(v.string()),
        license: v.string(),
        rank: v.number(),
        hash: v.string(),
      }),
    ),
  }),

  // At most one row: the import running now. Imports share `placesStaging`, so
  // two at once would mix their changes. It expires in case a run is killed.
  placeImports: defineTable({
    importId: v.string(),
    region: v.string(),
    release: v.string(),
    expiresAt: v.number(),
  }),

  // What each recent import loaded, as a gzipped file in Convex storage, so a
  // bad release can be rolled back after Overture has deleted the old one.
  placeSnapshots: defineTable({
    region: v.string(),
    release: v.string(),
    storageId: v.id("_storage"),
    placeCount: v.number(),
  }).index("by_region", ["region"]),

  // One row per region whose import has finished. Its presence is what marks
  // the region as covered.
  placeRegions: defineTable({
    region: v.string(),
    release: v.string(),
    placeCount: v.number(),
    importedAt: v.number(),
  }).index("by_region", ["region"]),

  members: defineTable({
    notionId: v.id("notions"),
    userId: v.id("users"),
    role: v.union(v.literal("owner"), v.literal("member")),
    joinedAt: v.number(),
  })
    .index("by_notion", ["notionId"])
    .index("by_user", ["userId"])
    .index("by_notion_and_user", ["notionId", "userId"]),

  // One row per person who asked to join an approval-required Notion (the
  // `requiresApproval` lobby setting above). A row lives only on the open-door
  // path; invite-link and name-and-password joins never make one, because the
  // owner already granted those. The row is not a membership — the owner turns
  // a `pending` row into a `members` row with `notions.approveJoinRequest`.
  joinRequests: defineTable({
    notionId: v.id("notions"),
    userId: v.id("users"),
    state: v.union(v.literal("pending"), v.literal("approved"), v.literal("denied")),
    createdAt: v.number(),
    decidedAt: v.optional(v.number()),
    decidedBy: v.optional(v.id("users")),
  })
    .index("by_notion", ["notionId"])
    .index("by_notion_and_user", ["notionId", "userId"])
    .index("by_notion_and_state", ["notionId", "state"]),

  // One check-in per member per Notion (plan.md §5). A row is created in
  // "pending" the moment a user joins; the user moves it to "arrived" with a
  // single opt-in location read inside the Notion's geofence ring. Deliberately
  // holds no lat/lng — `distanceMeters` is computed in the mutation from
  // coordinates that are never written down, so the table can never become a
  // location history.
  checkIns: defineTable({
    notionId: v.id("notions"),
    userId: v.id("users"),
    state: v.union(
      v.literal("pending"),
      v.literal("arrived"),
      // The user declined to share a location. Not a no-show — just a
      // check-in with no location proof behind it.
      v.literal("unverified"),
      // Set only when the owner closes the Notion, for rows still pending.
      v.literal("no_show"),
    ),
    createdAt: v.number(),
    // When the user acted: arrived, declined, or was marked a no-show.
    resolvedAt: v.optional(v.number()),
    // Distance from the Notion's place at the moment of an "arrived" check-in,
    // rounded to 10 m. Absent for every other state.
    distanceMeters: v.optional(v.number()),
  })
    .index("by_notion", ["notionId"])
    .index("by_user", ["userId"])
    .index("by_notion_and_user", ["notionId", "userId"]),

  messages: defineTable({
    notionId: v.id("notions"),
    userId: v.id("users"),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_notion", ["notionId"]),

  // Opt-in contact sharing after a Notion (plan.md section 3.6). One row per
  // (notion, fromUser, toUser) triple: the sharer's explicit, per-member choice
  // to expose contact details to one other member of that same Notion. The
  // default is share-nothing — a row exists only because the sharer created it.
  //
  // The `fields` values are what the sharer TYPED and CONFIRMED, not a mirror of
  // the auth `users` row: the app never silently forwards someone's auth email.
  // Every field is optional, so a share can carry any subset the sharer picked.
  // Revoking deletes the row; the query in convex/contacts.ts returns a row only
  // to the one user it was shared WITH. All of this is enforced server-side.
  contactShares: defineTable({
    notionId: v.id("notions"),
    fromUserId: v.id("users"),
    toUserId: v.id("users"),
    fields: v.object({
      email: v.optional(v.string()),
      phone: v.optional(v.string()),
      social: v.optional(v.string()),
    }),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_notion", ["notionId"])
    // Every contact the caller has chosen to give out in this Notion.
    .index("by_notion_and_from", ["notionId", "fromUserId"])
    // Every contact that was shared WITH the caller in this Notion — the only
    // rows the caller is ever allowed to read the values of.
    .index("by_notion_and_to", ["notionId", "toUserId"])
    // The uniqueness key: one share row per sharer per recipient per Notion.
    .index("by_notion_and_from_and_to", ["notionId", "fromUserId", "toUserId"]),

  // Accountability after the activity (plan.md section 3.5, M3). One row per
  // (notion, reviewer, subject) triple: a review is always tied to one
  // specific Notion, never a free-floating rating of a person. Every
  // eligibility rule that guards a write lives in convex/reviews.ts.
  reviews: defineTable({
    notionId: v.id("notions"),
    reviewerId: v.id("users"),
    subjectId: v.id("users"),
    // Integer 1-5. Validated in the mutation, not just by the client.
    rating: v.number(),
    comment: v.string(),
    // Did the subject actually turn up? Feeds the no-show question in
    // plan.md section 3.4 without needing location tracking.
    showedUp: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_notion", ["notionId"])
    .index("by_notion_and_reviewer", ["notionId", "reviewerId"])
    // The uniqueness key: one review per reviewer per subject per Notion.
    .index("by_notion_and_reviewer_and_subject", ["notionId", "reviewerId", "subjectId"])
    // Drives the aggregate standing on the about-me profile.
    .index("by_subject", ["subjectId"]),

  // Below: tables for M4 group tools and the M2 AI trip planner. Pre-added
  // so parallel worktree agents (see plan.md) don't all edit this file —
  // each owns one table and its own convex/*.ts module.

  votes: defineTable({
    notionId: v.id("notions"),
    question: v.string(),
    options: v.array(v.string()),
    createdBy: v.id("users"),
    createdAt: v.number(),
    // Optional per-option geotag (CM4), parallel to `options` by index — this
    // is deliberate: it keeps `voteBallots.optionIndex` semantics untouched
    // and avoids restructuring `options` into a real voteOptions sub-table.
    // Convex array elements can't be `v.optional`, so an unset slot is `null`
    // rather than absent.
    optionGeotags: v.optional(
      v.array(
        v.union(
          v.object({
            lat: v.number(),
            lng: v.number(),
            placeId: v.optional(v.id("places")),
            label: v.optional(v.string()),
          }),
          v.null(),
        ),
      ),
    ),
  }).index("by_notion", ["notionId"]),

  voteBallots: defineTable({
    voteId: v.id("votes"),
    userId: v.id("users"),
    optionIndex: v.number(),
  })
    .index("by_vote", ["voteId"])
    .index("by_vote_and_user", ["voteId", "userId"]),

  scheduleSlots: defineTable({
    notionId: v.id("notions"),
    label: v.string(),
    startTime: v.number(),
    proposedBy: v.id("users"),
    createdAt: v.number(),
  }).index("by_notion", ["notionId"]),

  schedulePicks: defineTable({
    slotId: v.id("scheduleSlots"),
    userId: v.id("users"),
  })
    .index("by_slot", ["slotId"])
    .index("by_slot_and_user", ["slotId", "userId"]),

  // LettuceMeet-style availability polls. `scheduleSlots` above stays the
  // lightweight "propose one concrete time" layer; a poll is the layer under
  // it, where everyone paints the times they *could* do on a day x time grid
  // and the group reads the overlap off a heatmap.
  availabilityPolls: defineTable({
    notionId: v.id("notions"),
    title: v.string(),
    // "YYYY-MM-DD" local dates, ascending. Bounded by MAX_POLL_DATES.
    dates: v.array(v.string()),
    // Minutes from local midnight bounding each day column, and the height of
    // one cell. slotCount per day = (endMinute - startMinute) / slotMinutes.
    startMinute: v.number(),
    endMinute: v.number(),
    slotMinutes: v.number(),
    timeZone: v.string(),
    createdBy: v.id("users"),
    createdAt: v.number(),
    // Set when the group locks a winner; mirrors into a `scheduleSlots` row.
    finalizedDate: v.optional(v.string()),
    finalizedSlotIndex: v.optional(v.number()),
    finalizedSlotId: v.optional(v.id("scheduleSlots")),
  }).index("by_notion", ["notionId"]),

  // One row per (poll, user, date) holding that day's painted slot indexes.
  // Per-day rather than per-cell keeps writes small and rows bounded: a day
  // can hold at most 96 indexes (15-min cells over 24h).
  availabilityEntries: defineTable({
    pollId: v.id("availabilityPolls"),
    userId: v.id("users"),
    date: v.string(),
    slots: v.array(v.number()),
    updatedAt: v.number(),
  })
    .index("by_poll", ["pollId"])
    .index("by_poll_and_user", ["pollId", "userId"])
    .index("by_poll_and_user_and_date", ["pollId", "userId", "date"]),

  expenses: defineTable({
    notionId: v.id("notions"),
    paidBy: v.id("users"),
    description: v.string(),
    amountCents: v.number(),
    createdAt: v.number(),
  }).index("by_notion", ["notionId"]),

  equipmentItems: defineTable({
    notionId: v.id("notions"),
    label: v.string(),
    addedBy: v.id("users"),
    checkedBy: v.optional(v.id("users")),
  }).index("by_notion", ["notionId"]),

  tripItems: defineTable({
    notionId: v.id("notions"),
    order: v.number(),
    label: v.string(),
    timeLabel: v.string(),
    addedBy: v.id("users"),
    // Optional geotag (CM4, plan.md map architecture): mirrors the
    // `placeId` + denormalized lat/lng/name precedent from `notions.placeId`
    // — a cached `places` row can be evicted and the step still reads fine.
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    placeId: v.optional(v.id("places")),
    placeName: v.optional(v.string()),
  }).index("by_notion", ["notionId"]),

  // Collaborative map pins (collabmap.md CM1): any member can drop a pin on
  // the room's map — start/end/waypoint for a future route (CM2/CM3), or a
  // free-standing custom marker. No owner/creator restriction on edit/delete,
  // matching the trust model already used by votes/tripItems/equipment above.
  mapPins: defineTable({
    notionId: v.id("notions"),
    kind: v.union(
      v.literal("start"),
      v.literal("end"),
      v.literal("waypoint"),
      v.literal("custom"),
    ),
    label: v.optional(v.string()),
    lat: v.number(),
    lng: v.number(),
    placeId: v.optional(v.id("places")),
    color: v.optional(v.string()),
    createdBy: v.id("users"),
    createdAt: v.number(),
  }).index("by_notion", ["notionId"]),

  // Outside connections (plan.md §3.3, M5): a Notion can be wired to a social
  // app so its plan reaches a group that does not live in Rally. The first
  // provider is an outgoing Discord channel webhook. The provider seam lives
  // in convex/connectionProvider.ts; this table only holds the stored target.
  //
  // `endpoint` is a SECRET — a Discord webhook URL carries its own token — so
  // it is never returned to a client in full. convex/connections.ts gates all
  // reads to the Notion owner and only ever sends back a masked form.
  notionConnections: defineTable({
    notionId: v.id("notions"),
    provider: v.union(v.literal("discord")),
    endpoint: v.string(),
    // A short, non-secret description for the owner to recognise the target.
    label: v.string(),
    createdBy: v.id("users"),
    createdAt: v.number(),
    // Owner opt-in: when true, new room messages are forwarded to the channel.
    // Default false, so posting stays an explicit act, never automatic.
    forwardMessages: v.boolean(),
    // Bookkeeping for the panel: the last successful post and the last error.
    lastPostedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
  })
    .index("by_notion", ["notionId"])
    .index("by_notion_and_provider", ["notionId", "provider"]),

  // A route drawn or generated on a Notion's shared map (CM2/CM3). `mode`
  // records how the coordinates were produced so RallyMap can style and
  // re-derive them differently: "freedraw" is raw pointer input, never
  // snapped to roads; "drawn" is a click-placed vertex list that was sent
  // through the road-snapping walking action before being saved; "auto" is
  // the walking-directions geometry between two points end to end.
  mapRoutes: defineTable({
    notionId: v.id("notions"),
    mode: v.union(
      v.literal("freedraw"),
      v.literal("drawn"),
      v.literal("auto"),
    ),
    coordinates: v.array(v.object({ lat: v.number(), lng: v.number() })),
    startPinId: v.optional(v.id("mapPins")),
    endPinId: v.optional(v.id("mapPins")),
    distanceMeters: v.optional(v.number()),
    durationSeconds: v.optional(v.number()),
    label: v.optional(v.string()),
    color: v.optional(v.string()),
    createdBy: v.id("users"),
    createdAt: v.number(),
  }).index("by_notion", ["notionId"]),

  // Cache of openrouteservice pedestrian routes (convex/walking.ts), so the
  // "you → here" line and every re-derived route stop re-billing the provider.
  // A route is quasi-static — walking paths don't change with traffic — so a
  // long TTL is safe. `key` quantizes the ordered waypoint list to a ~35m grid
  // (the endpoints get snapped to the nearest path by the provider anyway), so
  // near-identical requests from the same or different users share one row.
  walkingRoutes: defineTable({
    key: v.string(),
    coordinates: v.array(v.array(v.number())),
    distanceMeters: v.number(),
    durationSeconds: v.number(),
    refreshedAt: v.number(),
  }).index("by_key", ["key"]),

  // -------------------------------------------------------------------------
  // People: friends, blocks, invites, inbox (built in J1, used by every job).
  // -------------------------------------------------------------------------

  // Used by: all jobs, through convex/access.ts and convex/friends.ts.
  // One row per pair of people, whichever of them asked first. "declined" stays
  // so the same request cannot be sent again and again; the person who said no
  // can still ask later. Removing a friend deletes the row.
  friendships: defineTable({
    fromUserId: v.id("users"),
    toUserId: v.id("users"),
    state: v.union(v.literal("pending"), v.literal("accepted"), v.literal("declined")),
    createdAt: v.number(),
    respondedAt: v.optional(v.number()),
  })
    .index("by_from_user_and_to_user", ["fromUserId", "toUserId"])
    .index("by_from_user_and_state", ["fromUserId", "state"])
    .index("by_to_user_and_state", ["toUserId", "state"]),

  // Used by: all jobs, through convex/access.ts. A block works in both
  // directions, but only the person who made it may see or undo it.
  blocks: defineTable({
    blockerId: v.id("users"),
    blockedId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_blocker_and_blocked", ["blockerId", "blockedId"])
    .index("by_blocked", ["blockedId"]),

  // Used by: J1, J3, J6, J7, through convex/invites.ts. At most one row per
  // Notion and person, kept for good: that is what stops the same invite being
  // sent twice. An invite is not a membership; only a yes makes a `members` row.
  notionInvites: defineTable({
    notionId: v.id("notions"),
    toUserId: v.id("users"),
    // The person inviting, or the person a helper robot invites for. For a lobby
    // robot acting alone, the robot's own `users` row.
    fromUserId: v.id("users"),
    sentBy: v.union(v.literal("person"), v.literal("helper"), v.literal("robot")),
    // Why this suits you, in the sender's words. Shown on the invite.
    reason: v.optional(v.string()),
    // A sponsor influenced this suggestion. The invite must say so.
    sponsored: v.boolean(),
    // "withdrawn": the plan closed or fell through, or one of you blocked the other.
    state: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("declined"),
      v.literal("withdrawn"),
    ),
    createdAt: v.number(),
    respondedAt: v.optional(v.number()),
  })
    .index("by_notion_and_to_user", ["notionId", "toUserId"])
    .index("by_notion_and_state", ["notionId", "state"])
    .index("by_to_user_and_state", ["toUserId", "state"]),

  // Used by: all jobs. Write only through `notify()` in convex/notifications.ts,
  // which is also where J5 adds phone and browser alerts.
  notifications: defineTable({
    userId: v.id("users"),
    // Which feature it is from. "invite" rows exist for alerts; the inbox shows
    // the invite itself instead.
    kind: v.union(
      v.literal("friend"),
      v.literal("invite"),
      v.literal("plan"),
      v.literal("lobby"),
      v.literal("party"),
      v.literal("supervision"),
      v.literal("safehand"),
      v.literal("let_know"),
      v.literal("general"),
    ),
    text: v.string(),
    // A path inside Rally, e.g. "/notion/<id>".
    link: v.optional(v.string()),
    // The person it is about, if any. Nothing is sent across a block.
    fromUserId: v.optional(v.id("users")),
    read: v.boolean(),
    createdAt: v.number(),
    // The phone and browser alert for this notice (convex/push.ts). "off": there
    // was nowhere to send it. "sent": a push service accepted it for at least one
    // device, which does not prove that anyone saw it.
    alertState: v.optional(
      v.union(v.literal("off"), v.literal("waiting"), v.literal("sent"), v.literal("failed")),
    ),
    // Devices still to be reached. Each retry works through what is left.
    alertTo: v.optional(v.array(v.id("pushSubscriptions"))),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_read", ["userId", "read"]),

  // Used by: J5. One row per browser or phone that agreed to alerts. The fields
  // are the browser's own PushSubscription. SECRET: never return a row to anyone.
  pushSubscriptions: defineTable({
    userId: v.id("users"),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    createdAt: v.number(),
    lastSucceededAt: v.optional(v.number()),
    lastFailedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_endpoint", ["endpoint"]),

  // -------------------------------------------------------------------------
  // The Lobby. The raised hand itself is `statuses`, above.
  // -------------------------------------------------------------------------

  // Used by: J3. Who is looking around without a hand up. Others only ever see
  // a count, never who. One row per person; stale after a while without a visit.
  lobbyVisits: defineTable({
    userId: v.id("users"),
    lat: v.number(),
    lng: v.number(),
    lastSeenAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_lat", ["lat"])
    .index("by_last_seen_at", ["lastSeenAt"]),

  // Used by: J3, J6, J8. Friends going into the Lobby together.
  parties: defineTable({
    createdBy: v.id("users"),
    state: v.union(v.literal("forming"), v.literal("active"), v.literal("ended")),
    // Set when a group goes back in together after a plan (J8).
    fromNotionId: v.optional(v.id("notions")),
    createdAt: v.number(),
  }).index("by_created_by_and_state", ["createdBy", "state"]),

  // Used by: J3, J6, J8. Everyone agrees to join, so a row starts as "invited".
  partyMembers: defineTable({
    partyId: v.id("parties"),
    userId: v.id("users"),
    state: v.union(
      v.literal("invited"),
      v.literal("in"),
      v.literal("declined"),
      v.literal("left"),
    ),
    createdAt: v.number(),
    respondedAt: v.optional(v.number()),
  })
    .index("by_party_and_state", ["partyId", "state"])
    .index("by_party_and_user", ["partyId", "userId"])
    .index("by_user_and_state", ["userId", "state"]),

  // Used by: J6, convex/robots.ts. One row per part of a city a robot has looked
  // at. It stops robots coming back too soon, or for hands they already know.
  robotAreas: defineTable({
    area: v.string(),
    nextLookAt: v.number(),
    // The hands the AI has already been asked about. Bounded in convex/robots.ts.
    seen: v.array(v.string()),
  }).index("by_area", ["area"]),

  // Used by: J6. How many times robots called the AI in each hour, for the limits
  // on what it can cost.
  robotCalls: defineTable({
    // The start of the hour, epoch ms.
    hour: v.number(),
    calls: v.number(),
  }).index("by_hour", ["hour"]),

  // Used by: J7. How often one person has called the helper's AI lately, one row
  // per person. Counts only: what they said to it is never stored.
  helperUses: defineTable({
    userId: v.id("users"),
    hourStart: v.number(),
    hourCount: v.number(),
    dayStart: v.number(),
    dayCount: v.number(),
  }).index("by_user", ["userId"]),

  // -------------------------------------------------------------------------
  // Supervision mode (J4).
  // -------------------------------------------------------------------------

  // Used by: J4. Also J5, since a supervisor can be a safehand contact. One
  // person followed by one other through one Notion.
  supervisions: defineTable({
    notionId: v.id("notions"),
    supervisedId: v.id("users"),
    supervisorId: v.id("users"),
    // asked -> accepted (or declined) -> active -> ended. Only the supervised
    // person may start it; they may end it at any time.
    state: v.union(
      v.literal("asked"),
      v.literal("accepted"),
      v.literal("declined"),
      v.literal("active"),
      v.literal("ended"),
    ),
    // Why it ended. "plan_over" and "left" still leave time to report "home safe".
    endReason: v.optional(
      v.union(
        v.literal("stopped"),
        v.literal("plan_over"),
        v.literal("left"),
        v.literal("not_friends"),
      ),
    ),
    // Off unless the supervised person turns it on.
    shareLocation: v.boolean(),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
  })
    .index("by_notion_and_supervised", ["notionId", "supervisedId"])
    .index("by_supervised_and_state", ["supervisedId", "state"])
    .index("by_supervisor_and_state", ["supervisorId", "state"]),

  // Used by: J4. One row per report the plan expects or the person made. A row
  // still "due" after `dueAt` is late, and the supervisor is alerted once.
  supervisionReports: defineTable({
    supervisionId: v.id("supervisions"),
    kind: v.union(
      v.literal("arrived"),
      v.literal("moving_on"),
      v.literal("heading_home"),
      v.literal("home_safe"),
    ),
    state: v.union(v.literal("due"), v.literal("late"), v.literal("made")),
    dueAt: v.optional(v.number()),
    madeAt: v.optional(v.number()),
    // The plan step it is about, if there is one.
    tripItemId: v.optional(v.id("tripItems")),
    note: v.optional(v.string()),
  })
    .index("by_supervision", ["supervisionId"])
    .index("by_state_and_due_at", ["state", "dueAt"]),

  // Used by: J4. The supervised person's positions, and nobody else's, for the
  // supervisor only. A scheduled job deletes them after 60 days, by `recordedAt`.
  supervisionLocations: defineTable({
    supervisionId: v.id("supervisions"),
    lat: v.number(),
    lng: v.number(),
    accuracyMeters: v.optional(v.number()),
    recordedAt: v.number(),
  })
    .index("by_supervision_and_recorded_at", ["supervisionId", "recordedAt"])
    .index("by_recorded_at", ["recordedAt"]),

  // Used by: J4. The private chat between the two of them.
  supervisionMessages: defineTable({
    supervisionId: v.id("supervisions"),
    userId: v.id("users"),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_supervision", ["supervisionId"]),

  // -------------------------------------------------------------------------
  // Safehand (J5).
  // -------------------------------------------------------------------------

  // Used by: J5. An alarm someone sets for themselves, with or without a Notion.
  safehands: defineTable({
    userId: v.id("users"),
    contactId: v.id("users"),
    // The contact agrees beforehand. It must not be armed until they do.
    contactState: v.union(v.literal("asked"), v.literal("agreed"), v.literal("declined")),
    notionId: v.optional(v.id("notions")),
    // "button": press by `dueAt`. "area": confirm being back in `area` by then.
    trigger: v.union(v.literal("button"), v.literal("area")),
    area: v.optional(
      v.object({
        lat: v.number(),
        lng: v.number(),
        radiusMeters: v.number(),
        label: v.optional(v.string()),
      }),
    ),
    level: v.union(v.literal("alert"), v.literal("distress")),
    // set_up -> armed -> asking ("Are you okay?", until `askUntil`) -> set_off.
    // "safe": they answered in time. "cancelled": they turned it off.
    state: v.union(
      v.literal("set_up"),
      v.literal("armed"),
      v.literal("asking"),
      v.literal("set_off"),
      v.literal("safe"),
      v.literal("cancelled"),
    ),
    // 0 until it is first armed.
    dueAt: v.number(),
    askUntil: v.optional(v.number()),
    // What the contact is sent if it goes off.
    sendLocation: v.boolean(),
    sendPlan: v.boolean(),
    message: v.optional(v.string()),
    // Only from a tap by the user, and only when `sendLocation` is on.
    lastLocation: v.optional(v.object({ lat: v.number(), lng: v.number(), at: v.number() })),
    // When the user last sent the contact a test alert.
    lastTestAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_user_and_state", ["userId", "state"])
    .index("by_contact_and_state", ["contactId", "state"])
    // For the safety check in convex/crons.ts, which finds any missed timer.
    .index("by_state_and_due_at", ["state", "dueAt"])
    .index("by_state_and_ask_until", ["state", "askUntil"]),

  // Used by: J5. The log: one row each time a safehand goes off, holding a copy
  // of what was sent, so later edits to the safehand do not change the record.
  safehandIncidents: defineTable({
    safehandId: v.id("safehands"),
    userId: v.id("users"),
    contactId: v.id("users"),
    notionId: v.optional(v.id("notions")),
    level: v.union(v.literal("alert"), v.literal("distress")),
    message: v.optional(v.string()),
    location: v.optional(v.object({ lat: v.number(), lng: v.number(), at: v.number() })),
    // The plan as it was at that moment, if it was sent.
    plan: v.optional(
      planBasics.extend({
        stops: v.array(
          v.object({
            label: v.string(),
            timeLabel: v.string(),
            placeName: v.optional(v.string()),
          }),
        ),
      }),
    ),
    // The contact's notice, which knows whether an alert could be delivered.
    noticeId: v.optional(v.id("notifications")),
    setOffAt: v.number(),
    contactSeenAt: v.optional(v.number()),
    // When the user said they are fine after all.
    resolvedAt: v.optional(v.number()),
  })
    .index("by_safehand", ["safehandId"])
    .index("by_user", ["userId"])
    .index("by_contact", ["contactId"]),

  // Used by: J5. "Let a friend know you're there": one row per message, holding a
  // copy of the plan's basics. The copy is all the friend can see, so nothing that
  // later happens in the room reaches them.
  letKnows: defineTable({
    notionId: v.id("notions"),
    fromUserId: v.id("users"),
    toUserId: v.id("users"),
    text: v.string(),
    plan: planBasics,
    createdAt: v.number(),
  }).index("by_notion_and_from_user_and_to_user", ["notionId", "fromUserId", "toUserId"]),
});
