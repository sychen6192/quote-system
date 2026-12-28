import { unstable_isUnrecognizedActionError } from "next/navigation";

/**
 * Why a Server Action threw instead of answering, which its error seldom tells:
 * - outdated: the server was upgraded since this page was loaded and has no such action any more;
 * - expired: the proxy refused it with 401;
 * - failed: the server, or something in front of it, answered with an error;
 * - unreachable: no connection, or the server is restarting.
 * With the last two it may have done what it was asked.
 */
export type ThrownReason = "outdated" | "expired" | "failed" | "unreachable";

export async function thrownReason(
  error: unknown,
  fetchFn: (input: string, init: RequestInit) => Promise<Pick<Response, "status">> = (input, init) =>
    fetch(input, init)
): Promise<ThrownReason> {
  if (unstable_isUnrecognizedActionError(error)) return "outdated";
  try {
    const { status } = await fetchFn("/api/session", { cache: "no-store" });
    if (status === 401) return "expired";
    // A TypeError is a request without an answer: the connection is back by now.
    if (status === 204 && !(error instanceof TypeError)) return "failed";
  } catch {
    // Still no answer.
  }
  return "unreachable";
}
