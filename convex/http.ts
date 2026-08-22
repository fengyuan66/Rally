import { httpRouter } from "convex/server";
import { auth } from "./auth";

const http = httpRouter();

// Mounts the /api/auth/* routes @convex-dev/auth needs (token exchange, and
// the OAuth callbacks if a provider is ever added alongside Password).
auth.addHttpRoutes(http);

export default http;
