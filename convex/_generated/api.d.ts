/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as afterwards from "../afterwards.js";
import type * as ai from "../ai.js";
import type * as auth from "../auth.js";
import type * as availability from "../availability.js";
import type * as checkins from "../checkins.js";
import type * as connectionProvider from "../connectionProvider.js";
import type * as connections from "../connections.js";
import type * as contacts from "../contacts.js";
import type * as copyNotion from "../copyNotion.js";
import type * as crons from "../crons.js";
import type * as equipment from "../equipment.js";
import type * as expenses from "../expenses.js";
import type * as friends from "../friends.js";
import type * as geo from "../geo.js";
import type * as hands from "../hands.js";
import type * as helper from "../helper.js";
import type * as http from "../http.js";
import type * as idCheck from "../idCheck.js";
import type * as idCheckProvider from "../idCheckProvider.js";
import type * as identity from "../identity.js";
import type * as invites from "../invites.js";
import type * as joinGuesses from "../joinGuesses.js";
import type * as joinSecret from "../joinSecret.js";
import type * as letKnow from "../letKnow.js";
import type * as lobby from "../lobby.js";
import type * as lobbyRobot from "../lobbyRobot.js";
import type * as mapFeatures from "../mapFeatures.js";
import type * as membership from "../membership.js";
import type * as messages from "../messages.js";
import type * as notifications from "../notifications.js";
import type * as notions from "../notions.js";
import type * as parties from "../parties.js";
import type * as places from "../places.js";
import type * as placesImport from "../placesImport.js";
import type * as planMinimum from "../planMinimum.js";
import type * as push from "../push.js";
import type * as pushSend from "../pushSend.js";
import type * as reviews from "../reviews.js";
import type * as robotPlaces from "../robotPlaces.js";
import type * as robotWords from "../robotWords.js";
import type * as robots from "../robots.js";
import type * as safehand from "../safehand.js";
import type * as schedule from "../schedule.js";
import type * as seed from "../seed.js";
import type * as sponsorship from "../sponsorship.js";
import type * as sponsorshipProvider from "../sponsorshipProvider.js";
import type * as statuses from "../statuses.js";
import type * as supervision from "../supervision.js";
import type * as tripPlanner from "../tripPlanner.js";
import type * as users from "../users.js";
import type * as venues from "../venues.js";
import type * as votes from "../votes.js";
import type * as walking from "../walking.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  afterwards: typeof afterwards;
  ai: typeof ai;
  auth: typeof auth;
  availability: typeof availability;
  checkins: typeof checkins;
  connectionProvider: typeof connectionProvider;
  connections: typeof connections;
  contacts: typeof contacts;
  copyNotion: typeof copyNotion;
  crons: typeof crons;
  equipment: typeof equipment;
  expenses: typeof expenses;
  friends: typeof friends;
  geo: typeof geo;
  hands: typeof hands;
  helper: typeof helper;
  http: typeof http;
  idCheck: typeof idCheck;
  idCheckProvider: typeof idCheckProvider;
  identity: typeof identity;
  invites: typeof invites;
  joinGuesses: typeof joinGuesses;
  joinSecret: typeof joinSecret;
  letKnow: typeof letKnow;
  lobby: typeof lobby;
  lobbyRobot: typeof lobbyRobot;
  mapFeatures: typeof mapFeatures;
  membership: typeof membership;
  messages: typeof messages;
  notifications: typeof notifications;
  notions: typeof notions;
  parties: typeof parties;
  places: typeof places;
  placesImport: typeof placesImport;
  planMinimum: typeof planMinimum;
  push: typeof push;
  pushSend: typeof pushSend;
  reviews: typeof reviews;
  robotPlaces: typeof robotPlaces;
  robotWords: typeof robotWords;
  robots: typeof robots;
  safehand: typeof safehand;
  schedule: typeof schedule;
  seed: typeof seed;
  sponsorship: typeof sponsorship;
  sponsorshipProvider: typeof sponsorshipProvider;
  statuses: typeof statuses;
  supervision: typeof supervision;
  tripPlanner: typeof tripPlanner;
  users: typeof users;
  venues: typeof venues;
  votes: typeof votes;
  walking: typeof walking;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
