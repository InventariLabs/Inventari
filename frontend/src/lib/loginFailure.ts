import { apiErrorStatus } from "@/lib/errors";

/**
 * Which sentence a failed sign-in deserves. "Invalid email or password" for
 * every failure would make a rate-limited reader, or one with no connection,
 * change a password that is correct.
 */
export function loginFailureKey(error: unknown): string {
  const status = apiErrorStatus(error);
  // No response at all — the request never reached the server.
  if (status === null) return "login.networkError";
  if (status === 401 || status === 403) return "invalidCredentials";
  if (status === 429) return "login.tooManyAttempts";
  if (status >= 500) return "login.serverError";
  return "login.failed";
}
