// The public endpoints behind a customer's link. What an answer does to the
// quote is covered against Postgres in services/quote-links.integration.test.ts.
const afterTasks: (() => unknown)[] = [];
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: (task: () => unknown) => void afterTasks.push(task),
}));
jest.mock("@/lib/auth/guard", () => ({ getSignedIn: jest.fn(), isAuthenticated: jest.fn(async () => false) }));
jest.mock("@/services/quote-links", () => ({
  answerQuote: jest.fn(),
  findOpenSharedQuote: jest.fn(),
  recordQuoteView: jest.fn(),
}));
jest.mock("@/services/answer-mail", () => ({ notifyOfAnswer: jest.fn() }));
jest.mock("@/services/settings", () => ({ getSettings: jest.fn(), getBrandingAsset: jest.fn() }));
jest.mock("@/lib/pdf/response", () => ({ quotePdfResponse: jest.fn() }));

import { NextRequest } from "next/server";
import { POST as answer } from "@/app/api/q/[token]/answer/route";
import { GET as pdf } from "@/app/api/q/[token]/pdf/route";
import { GET as stamp } from "@/app/api/q/[token]/stamp/route";
import { POST as view } from "@/app/api/q/[token]/view/route";
import { getSignedIn } from "@/lib/auth/guard";
import { quotePdfResponse } from "@/lib/pdf/response";
import { MAX_ANSWER_BYTES } from "@/lib/schemas/quote-answer";
import { newShareKey, shareToken } from "@/lib/server/share-token";
import { notifyOfAnswer } from "@/services/answer-mail";
import { answerQuote, findOpenSharedQuote, recordQuoteView } from "@/services/quote-links";
import { getBrandingAsset, getSettings } from "@/services/settings";
import { SHARED_VIEWER } from "../../helpers/guard";
import { testSettings } from "../actions/helpers";

const ORIGINAL_ENV = { ...process.env };
const HOST = "quote.example.com";
const mockAnswer = answerQuote as jest.Mock;
const mockFind = findOpenSharedQuote as jest.Mock;
const mockSignedIn = getSignedIn as jest.Mock;
const quote = { id: 5, quotationNumber: "QT-1" };

let ip = 0;
let token: string;

beforeEach(() => {
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
  ip += 1;
  token = shareToken(newShareKey());
  afterTasks.length = 0;
  (getSettings as jest.Mock).mockResolvedValue(testSettings());
  mockAnswer.mockResolvedValue({ quote, refusal: null });
  mockFind.mockResolvedValue(quote);
  mockSignedIn.mockResolvedValue(null);
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  process.env = ORIGINAL_ENV;
});

function request(path: string, { headers = {}, ...init }: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(`https://${HOST}/api/q/${path}`, {
    ...init,
    headers: { host: HOST, "x-forwarded-for": `203.0.113.${ip}`, ...headers },
  });
}
const params = (value = token) => ({ params: Promise.resolve({ token: value }) });

const ACCEPT = { decision: "accepted", name: "林佳蓉", version: "v1", signature: { strokes: [[10, 10, 200, 90]] } };
const post = (body: unknown, { to = token, headers }: { to?: string; headers?: Record<string, string> } = {}) =>
  answer(
    request(`${to}/answer`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { origin: `https://${HOST}`, "content-type": "application/json", ...headers },
    }),
    params(to)
  );

describe("POST /api/q/[token]/answer", () => {
  it("takes the answer with where it came from, and writes to the business afterwards", async () => {
    const res = await post(ACCEPT, { headers: { "user-agent": "x".repeat(500) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mockAnswer).toHaveBeenCalledWith(token, expect.objectContaining({ decision: "accepted", name: "林佳蓉" }), {
      today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      ip: `203.0.113.${ip}`,
      userAgent: "x".repeat(300),
      staff: null,
    });
    // The customer does not wait for the mail server.
    expect(notifyOfAnswer).not.toHaveBeenCalled();
    await afterTasks[0]();
    expect(notifyOfAnswer).toHaveBeenCalledWith(quote);
  });

  it.each([
    ["::ffff:192.0.2.7", "192.0.2.7"],
    ["2001:db8::7", "2001:db8::7"],
    ["<b>8.8.8.8</b>", null],
    ["x".repeat(3000), null],
  ])("keeps the address only if it is one", async (forwarded, stored) => {
    expect((await post(ACCEPT, { headers: { "x-forwarded-for": forwarded } })).status).toBe(200);
    expect(mockAnswer.mock.calls[0][2].ip).toBe(stored);
  });

  it("knows when it is given on a device somebody is signed in on", async () => {
    mockSignedIn.mockResolvedValue(SHARED_VIEWER);
    await post(ACCEPT);
    expect(mockAnswer.mock.calls[0][2].staff).toBe(SHARED_VIEWER);
  });

  it("refuses other sites", async () => {
    const res = await post(ACCEPT, { headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it("does not look at the body for an address this install did not make", async () => {
    const res = await post("x", { to: "a".repeat(36) });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "gone" });
  });

  it.each([
    [{ ...ACCEPT, name: " " }, { name: ["required"] }],
    ["not json", { _form: ["invalidValue"] }],
    [{ ...ACCEPT, comment: "x".repeat(MAX_ANSWER_BYTES) }, { _form: ["invalidValue"] }],
  ])("explains what is wrong with the input", async (body, fieldErrors) => {
    const res = await post(body);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "VALIDATION", fieldErrors });
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it.each([
    ["gone", 404],
    ["draft", 409],
    ["answered", 409],
    ["expired", 409],
    ["changed", 409],
  ])("%s → %d, without an email", async (refusal, status) => {
    mockAnswer.mockResolvedValue({ quote: null, refusal });
    const res = await post(ACCEPT);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: refusal });
    expect(afterTasks).toHaveLength(0);
  });

  it("hides what went wrong inside", async () => {
    mockAnswer.mockRejectedValue(new Error("password authentication failed for user postgres"));
    const res = await post(ACCEPT);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "INTERNAL" });
  });

  it("limits tries per link, whatever address they come from", async () => {
    for (let i = 0; i < 30; i++) {
      const res = await post(ACCEPT, { headers: { "x-forwarded-for": `198.51.100.${i}` } });
      expect(res.status).toBe(200);
    }
    expect((await post(ACCEPT, { headers: { "x-forwarded-for": "198.51.100.200" } })).status).toBe(429);
    expect((await post(ACCEPT, { to: shareToken(newShareKey()) })).status).toBe(200);
  });
});

describe("GET /api/q/[token]/pdf", () => {
  beforeEach(() => (quotePdfResponse as jest.Mock).mockImplementation(async () => new Response("%PDF")));

  it("hands out the file in the page's language", async () => {
    const res = await pdf(request(`${token}/pdf?lang=zh-TW&download=1`), params());
    expect(res.status).toBe(200);
    expect(mockFind).toHaveBeenCalledWith(token);
    expect(quotePdfResponse).toHaveBeenCalledWith(quote, { lang: "zh-TW", download: true });
  });

  it("404s without a quote to show", async () => {
    mockFind.mockResolvedValue(null);
    const res = await pdf(request(`${token}/pdf`), params());
    expect(res.status).toBe(404);
    expect(quotePdfResponse).not.toHaveBeenCalled();
  });

  it("limits how often one address may have it rendered", async () => {
    for (let i = 0; i < 30; i++) expect((await pdf(request(`${token}/pdf`), params())).status).toBe(200);
    expect((await pdf(request(`${token}/pdf`), params())).status).toBe(429);
  });
});

describe("GET /api/q/[token]/stamp", () => {
  beforeEach(() =>
    (getBrandingAsset as jest.Mock).mockResolvedValue({ data: Buffer.from("png"), mime: "image/png", version: "v1" })
  );

  it("shows the seal to whoever has a link, and keeps it out of shared caches", async () => {
    const res = await stamp(request(`${token}/stamp?v=v1`), params());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("private");
  });

  it("404s without a quote to show", async () => {
    mockFind.mockResolvedValue(null);
    expect((await stamp(request(`${token}/stamp`), params())).status).toBe(404);
    expect(getBrandingAsset).not.toHaveBeenCalled();
  });
});

describe("POST /api/q/[token]/view", () => {
  const open = () => view(request(`${token}/view`, { method: "POST" }), params());

  it("counts the customer, but nobody who is signed in", async () => {
    expect((await open()).status).toBe(204);
    expect(recordQuoteView).toHaveBeenCalledWith(token);
    mockSignedIn.mockResolvedValue(SHARED_VIEWER);
    expect((await open()).status).toBe(204);
    expect(recordQuoteView).toHaveBeenCalledTimes(1);
  });

  it("never bothers the customer with a failure", async () => {
    (recordQuoteView as jest.Mock).mockRejectedValueOnce(new Error("down"));
    expect((await open()).status).toBe(204);
  });
});
