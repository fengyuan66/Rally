import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Each safehand has its own timer. This catches any that was missed or late.
crons.interval("safehand safety check", { minutes: 1 }, internal.safehand.sweep, {});

export default crons;
