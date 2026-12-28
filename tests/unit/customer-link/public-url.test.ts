import { isPrivateOrigin, parsePublicUrl } from "@/lib/public-url";

describe("parsePublicUrl", () => {
  it.each([
    ["quote.example.com", "https://quote.example.com"],
    [" https://quote.example.com/ ", "https://quote.example.com"],
    ["http://quote.example.com:8080", "http://quote.example.com:8080"],
    ["HTTPS://Quote.Example.com", "https://quote.example.com"],
    ["localhost:3000", "https://localhost:3000"],
    ["https://報價.tw", "https://xn--v2qu9o.tw"],
  ])("%p → %p", (value, origin) => expect(parsePublicUrl(value)).toBe(origin));

  it.each([
    "",
    "   ",
    "https://",
    "ftp://quote.example.com",
    "javascript:alert(1)",
    "https://quote.example.com/app",
    "https://quote.example.com/?a=1",
    "https://quote.example.com/#top",
    "https://user:secret@quote.example.com",
    "not a url",
  ])("refuses %p", (value) => expect(parsePublicUrl(value)).toBeNull());
});

describe("isPrivateOrigin", () => {
  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://10.0.0.5",
    "http://172.16.0.1",
    "http://172.31.255.254",
    "http://192.168.1.20:3000",
    "http://169.254.1.1",
    "http://100.100.1.1",
    "http://nas:3000",
    "http://nas.local",
    "http://quote.lan",
    "http://[::1]:3000",
    "http://[fd12:3456::1]",
    "http://[fe80::1]",
    "not an origin",
  ])("%s is private", (origin) => expect(isPrivateOrigin(origin)).toBe(true));

  it.each([
    "https://quote.example.com",
    "https://quote.example.com.",
    "http://8.8.8.8",
    "http://172.15.0.1",
    "http://172.32.0.1",
    "http://192.169.0.1",
    "http://100.63.0.1",
    "http://100.128.0.1",
    "http://[2001:4860:4860::8888]",
    "https://fd.example.com",
  ])("%s is public", (origin) => expect(isPrivateOrigin(origin)).toBe(false));
});
