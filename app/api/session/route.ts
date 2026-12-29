export const dynamic = "force-dynamic";

/**
 * 204 for whoever is signed in; the proxy answers everybody else with 401.
 * A page asks when a Server Action threw instead of answering (useSession).
 */
export function GET() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
