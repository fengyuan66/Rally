import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Daily at 09:00 UTC, the small hours in Victoria.
crons.cron("delete old supervision locations", "0 9 * * *", internal.supervision.deleteOldLocations, {});

export default crons;
