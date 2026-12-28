jest.mock("@/db", () => ({ db: { transaction: jest.fn() } }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());

import { revalidatePath } from "next/cache";
import { setQuoteStatus } from "@/actions/quote-status";
import { db } from "@/db";
import { assertAuthenticated } from "@/lib/auth/guard";
import { SHARED_VIEWER } from "../../helpers/guard";
import { createTxMock } from "./helpers";

const mockTransaction = db.transaction as jest.Mock;
const mockAuth = assertAuthenticated as jest.Mock;

let txMock: ReturnType<typeof createTxMock>;

function useTx(current: string | null | undefined, signer?: string | null) {
  txMock = createTxMock({
    select: [current === undefined ? [] : [{ status: current }], signer === undefined ? [] : [{ name: signer }]],
  });
  mockTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(txMock.tx));
}

const lastSet = () => txMock.argsOf("update", "set")[0] as Record<string, unknown> | undefined;
const lastEvent = () => txMock.argsOf("insert", "values")[0];

beforeEach(() => {
  mockAuth.mockResolvedValue(SHARED_VIEWER);
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe("setQuoteStatus", () => {
  it("returns UNAUTHORIZED first", async () => {
    mockAuth.mockRejectedValueOnce(new Error("UNAUTHENTICATED"));
    await expect(setQuoteStatus(1, "sent")).resolves.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("validates id and status", async () => {
    await expect(setQuoteStatus("x", "expired")).resolves.toEqual({
      success: false,
      code: "VALIDATION",
      fieldErrors: { id: ["invalidId"], status: ["invalidStatus"] },
    });
    await expect(setQuoteStatus(1, "expired")).resolves.toMatchObject({
      fieldErrors: { status: ["invalidStatus"] },
    });
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND for a missing quote", async () => {
    useTx(undefined);
    await expect(setQuoteStatus(5, "sent")).resolves.toMatchObject({ code: "NOT_FOUND" });
  });

  it("draft → sent stamps sentAt and clears decidedAt", async () => {
    useTx("draft");
    await expect(setQuoteStatus(5, "sent")).resolves.toEqual({ success: true, id: 5 });
    const set = lastSet();
    expect(set).toMatchObject({ status: "sent", decidedAt: null });
    expect(set?.sentAt).toBeInstanceOf(Date);
    expect(set?.updatedAt).toBeInstanceOf(Date);
    expect(lastEvent()).toMatchObject({ quoteId: 5, type: "status_changed", data: { from: "draft", to: "sent" } });
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");
  });

  it.each(["accepted", "rejected"])("sent → %s stamps decidedAt", async (to) => {
    useTx("sent");
    await setQuoteStatus(5, to);
    const set = lastSet();
    expect(set?.status).toBe(to);
    expect(set?.decidedAt).toBeInstanceOf(Date);
    expect(set).not.toHaveProperty("sentAt");
  });

  it("accepted → draft clears decidedAt; a null status counts as draft", async () => {
    useTx("accepted");
    await setQuoteStatus(5, "draft");
    expect(lastSet()).toMatchObject({ status: "draft", decidedAt: null });

    useTx(null);
    await setQuoteStatus(5, "accepted");
    expect(lastEvent()).toMatchObject({ data: { from: "draft", to: "accepted" } });
  });

  it("withdraws what the customer answered online", async () => {
    useTx("rejected");
    await setQuoteStatus(5, "sent");
    expect(txMock.argsOf("update", "set")[1]).toEqual({ withdrawnAt: expect.any(Date) });
  });

  it("asks before it voids what the customer signed", async () => {
    useTx("accepted", "林佳蓉");
    await expect(setQuoteStatus(5, "draft")).resolves.toMatchObject({ success: false, code: "SIGNED", signer: "林佳蓉" });
    expect(txMock.calls.filter((c) => c.op !== "select")).toHaveLength(0);
    expect(revalidatePath).not.toHaveBeenCalled();

    // Whatever a client sends as options, only an explicit yes counts.
    useTx("accepted", "林佳蓉");
    await expect(setQuoteStatus(5, "draft", { voidSignature: "yes" } as never)).resolves.toMatchObject({ code: "SIGNED" });

    useTx("accepted", "林佳蓉");
    await expect(setQuoteStatus(5, "draft", { voidSignature: true })).resolves.toEqual({ success: true, id: 5 });
    expect(txMock.argsOf("update", "set")[1]).toEqual({ withdrawnAt: expect.any(Date) });
  });

  it("setting the current status again changes nothing, but brings the page up to date", async () => {
    useTx("sent");
    await expect(setQuoteStatus(5, "sent", { from: "draft" })).resolves.toEqual({ success: true, id: 5 });
    expect(txMock.calls.filter((c) => c.op === "update")).toHaveLength(0);
    expect(txMock.calls.filter((c) => c.op === "insert")).toHaveLength(0);
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");
  });

  it("does not override what the page did not know: the customer declined meanwhile", async () => {
    useTx("rejected");
    await expect(setQuoteStatus(5, "accepted", { from: "sent" })).resolves.toMatchObject({ success: false, code: "CONFLICT" });
    expect(txMock.calls.filter((c) => c.op !== "select")).toHaveLength(0);
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");

    useTx("sent");
    await expect(setQuoteStatus(5, "accepted", { from: "sent" })).resolves.toEqual({ success: true, id: 5 });
    await expect(setQuoteStatus(5, "accepted", { from: "expired" as never })).resolves.toMatchObject({
      fieldErrors: { from: ["invalidStatus"] },
    });
  });

  it("names who signed also to a page that did not know", async () => {
    useTx("accepted", "林佳蓉");
    await expect(setQuoteStatus(5, "rejected", { from: "sent" })).resolves.toMatchObject({ code: "SIGNED", signer: "林佳蓉" });
  });

  it("returns a generic INTERNAL error", async () => {
    mockTransaction.mockRejectedValueOnce(new Error("boom"));
    await expect(setQuoteStatus(5, "sent")).resolves.toEqual({
      success: false,
      code: "INTERNAL",
      message: "Failed to change quote status",
    });
  });
});
