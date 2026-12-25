import { ConvexError } from "convex/values";

/**
 * The sentence to show someone when a server call is refused. Rules written with
 * `ConvexError` carry their text to the browser everywhere; a plain `Error` only
 * does in development, wrapped in debugging detail that is stripped here.
 */
export function errorText(cause: unknown, fallback = "That didn’t work. Try again."): string {
  if (cause instanceof ConvexError && typeof cause.data === "string") return cause.data;
  const message = cause instanceof Error ? cause.message : "";
  return /Uncaught Error: (.+)/.exec(message)?.[1] ?? fallback;
}
