import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { GET } from "@/app/api/session/route";
import { thrownReason } from "@/components/app-shell/thrown-reason";
import { decideProxyAction } from "@/lib/auth/proxy-rules";

const refused = new Error("An unexpected response was received from the server.");
const noAnswer = new TypeError("Failed to fetch");
const answers = (status: number) => jest.fn(async () => ({ status }));

describe("thrownReason", () => {
  it.each([
    ["the session has expired", refused, 401, "expired"],
    ["the session expired while the connection was away", noAnswer, 401, "expired"],
    ["the action failed, or something on the way refused it", refused, 204, "failed"],
    ["the connection was lost for a moment", noAnswer, 204, "unreachable"],
    ["a reverse proxy answers for an app that restarts", refused, 502, "unreachable"],
    ["something else than the app answers everything", refused, 200, "unreachable"],
  ])("%s", async (_, error, status, reason) => {
    const fetchFn = answers(status);
    await expect(thrownReason(error, fetchFn)).resolves.toBe(reason);
    expect(fetchFn).toHaveBeenCalledWith("/api/session", { cache: "no-store" });
  });

  it("knows an action that is gone after an upgrade by its error", async () => {
    const fetchFn = answers(204);
    await expect(thrownReason(new UnrecognizedActionError("not found"), fetchFn)).resolves.toBe("outdated");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("still gets no answer", async () => {
    await expect(thrownReason(refused, jest.fn().mockRejectedValue(noAnswer))).resolves.toBe("unreachable");
  });
});

describe("GET /api/session", () => {
  it("answers whoever gets to it, which the proxy decides", async () => {
    const response = GET();
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const request = { pathname: "/api/session", search: "", method: "GET", isServerAction: false };
    const decide = (authEnabled: boolean, authenticated: boolean) =>
      decideProxyAction({ ...request, authEnabled, authenticated }).action;
    expect([decide(true, true), decide(true, false), decide(false, false)]).toEqual(["next", "unauthorized", "next"]);
  });
});
