import { readJson, requestOrigin } from "@/lib/auth/http";

const headers = (values: Record<string, string>) => new Headers(values);

describe("requestOrigin", () => {
  it.each([
    [{ host: "localhost:3000" }, "http://localhost:3000"],
    [{ host: "quote.example.com", "x-forwarded-proto": "https" }, "https://quote.example.com"],
    [
      { host: "app:3000", "x-forwarded-host": "quote.example.com, proxy", "x-forwarded-proto": "https, http" },
      "https://quote.example.com",
    ],
    [{}, null],
    [{ host: "not a host" }, null],
  ])("%j → %p", (values, origin) => expect(requestOrigin(headers(values as Record<string, string>))).toBe(origin));
});

describe("readJson", () => {
  const post = (body: BodyInit | null) =>
    new Request("http://localhost/", { method: "POST", body, duplex: "half" } as RequestInit);

  it("reads a body within the limit", async () => {
    await expect(readJson(post('{"name":"林佳蓉"}'), 100)).resolves.toEqual({ name: "林佳蓉" });
  });

  it.each([
    ["no body", null],
    ["something else", "decision=accepted"],
    ["a body over the limit", JSON.stringify("x".repeat(200))],
  ])("gives nothing for %s", async (_name, body) => {
    await expect(readJson(post(body), 100)).resolves.toBeUndefined();
  });

  it("stops reading at the limit when no length was announced", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(64).fill(32));
      },
    });
    await expect(readJson(post(endless), 1000)).resolves.toBeUndefined();
    expect(sent).toBeLessThan(30);
  });
});
