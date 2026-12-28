/**
 * Why a Server Action threw instead of answering, which its error does not tell:
 * - expired: the proxy refused it with 401;
 * - outdated: the server was upgraded since this page was loaded and has no such action any more;
 * - unreachable: no connection, or the server is restarting. It may have done what it was asked.
 */
export type ThrownReason = "expired" | "outdated" | "unreachable";

export async function thrownReason(
  error: unknown,
  fetchFn: (input: string, init: RequestInit) => Promise<Pick<Response, "status">> = (input, init) =>
    fetch(input, init)
): Promise<ThrownReason> {
  try {
    const { status } = await fetchFn("/api/session", { cache: "no-store" });
    if (status === 401) return "expired";
    // A TypeError is a request without an answer: the connection is back by now.
    if (status < 500 && !(error instanceof TypeError)) return "outdated";
  } catch {
    // Still no answer.
  }
  return "unreachable";
}
