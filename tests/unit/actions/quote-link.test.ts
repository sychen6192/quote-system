jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/headers", () => ({ headers: jest.fn() }));
jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());
jest.mock("@/lib/auth/accounts", () => ({ authMode: jest.fn() }));
jest.mock("@/services/settings", () => ({ getSettings: jest.fn() }));
jest.mock("@/db", () => ({ db: {} }));
jest.mock("@/services/quote-links", () => ({
  ...jest.requireActual("@/services/quote-links"),
  ensureQuoteLink: jest.fn(),
  removeQuoteLink: jest.fn(),
}));

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { createQuoteLink, deleteQuoteLink } from "@/actions/quote-link";
import { authMode } from "@/lib/auth/accounts";
import { assertAuthenticated } from "@/lib/auth/guard";
import { newShareKey, shareToken } from "@/lib/server/share-token";
import { StatusChanged, ensureQuoteLink, removeQuoteLink } from "@/services/quote-links";
import { getSettings } from "@/services/settings";
import { SHARED_VIEWER } from "../../helpers/guard";
import { testSettings } from "./helpers";

const ORIGINAL_ENV = { ...process.env };
const mockAuth = assertAuthenticated as jest.Mock;
const mockEnsure = ensureQuoteLink as jest.Mock;
const mockRemove = removeQuoteLink as jest.Mock;
const mockSettings = getSettings as jest.Mock;
const key = newShareKey();

beforeEach(() => {
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
  mockAuth.mockResolvedValue(SHARED_VIEWER);
  (authMode as jest.Mock).mockResolvedValue("password");
  (headers as jest.Mock).mockResolvedValue(new Headers({ host: "nas.local:3000" }));
  mockSettings.mockResolvedValue(testSettings());
  mockEnsure.mockResolvedValue(key);
  mockRemove.mockResolvedValue(undefined);
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe("createQuoteLink", () => {
  it("hands out the address where the app is used, in the page's language", async () => {
    await expect(createQuoteLink(5, "zh-TW")).resolves.toEqual({
      success: true,
      url: `http://nas.local:3000/zh-TW/q/${shareToken(key)}`,
    });
    expect(mockEnsure).toHaveBeenCalledWith(SHARED_VIEWER, 5, { markSent: true, origin: "http://nas.local:3000" });
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");
  });

  it("prefers the public address from Settings, and remembers where staff use the app", async () => {
    const quote = { ...testSettings().quote, publicUrl: "https://quote.example.com" };
    mockSettings.mockResolvedValue(testSettings({ quote }));
    await expect(createQuoteLink(5, "fr")).resolves.toMatchObject({
      url: `https://quote.example.com/en/q/${shareToken(key)}`,
    });
    expect(mockEnsure.mock.calls[0][2].origin).toBe("http://nas.local:3000");
  });

  it("tells a page that is behind, and brings it up to date", async () => {
    mockEnsure.mockRejectedValueOnce(new StatusChanged(5, "rejected", "sent"));
    await expect(createQuoteLink(5, "en", "sent")).resolves.toMatchObject({ success: false, code: "CONFLICT" });
    expect(mockEnsure.mock.calls[0][2]).toMatchObject({ markSent: true, seen: "sent" });
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");
    await expect(createQuoteLink(5, "en", "expired" as never)).resolves.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { from: ["invalidStatus"] },
    });
    expect(mockEnsure).toHaveBeenCalledTimes(1);
  });

  it("makes none while anybody can open the app, or without AUTH_SECRET", async () => {
    (authMode as jest.Mock).mockResolvedValue("off");
    await expect(createQuoteLink(5, "en")).resolves.toMatchObject({ success: false, code: "SHARING_OFF" });
    (authMode as jest.Mock).mockResolvedValue("password");
    delete process.env.AUTH_SECRET;
    await expect(createQuoteLink(5, "en")).resolves.toMatchObject({ success: false, code: "SHARING_OFF" });
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  it("answers UNAUTHORIZED, VALIDATION, NOT_FOUND and INTERNAL like the other actions", async () => {
    mockAuth.mockRejectedValueOnce(new Error("UNAUTHENTICATED"));
    await expect(createQuoteLink(5, "en")).resolves.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(createQuoteLink("5", "en")).resolves.toMatchObject({ code: "VALIDATION" });
    mockEnsure.mockResolvedValueOnce(null);
    await expect(createQuoteLink(5, "en")).resolves.toMatchObject({ code: "NOT_FOUND" });
    mockEnsure.mockRejectedValueOnce(new Error("down"));
    await expect(createQuoteLink(5, "en")).resolves.toMatchObject({ code: "INTERNAL" });
  });
});

describe("deleteQuoteLink", () => {
  it("turns the link off", async () => {
    await expect(deleteQuoteLink(5)).resolves.toEqual({ success: true });
    expect(mockRemove).toHaveBeenCalledWith(SHARED_VIEWER, 5);
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");
  });

  it("answers UNAUTHORIZED, VALIDATION and INTERNAL like the other actions", async () => {
    mockAuth.mockRejectedValueOnce(new Error("UNAUTHENTICATED"));
    await expect(deleteQuoteLink(5)).resolves.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(deleteQuoteLink(0)).resolves.toMatchObject({ code: "VALIDATION" });
    mockRemove.mockRejectedValueOnce(new Error("down"));
    await expect(deleteQuoteLink(5)).resolves.toMatchObject({ code: "INTERNAL" });
  });
});
