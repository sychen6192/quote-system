import { css, escapeHtml, html, lines } from "@/lib/email/html";
import { formatAddress, uniqueEmails } from "@/lib/email/address";
import { plainText } from "@/lib/email/layout";

describe("html", () => {
  it("escapes text and attribute values, but not its own output", () => {
    const evil = `"><script>alert('x')</script>&`;
    const inner = html`<b title="${evil}">${evil}</b>`;
    const escaped = "&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;";
    expect(inner.value).toBe(`<b title="${escaped}">${escaped}</b>`);
    expect(html`<p>${inner}${[inner, "<", 3]}</p>`.value).toBe(`<p>${inner.value}${inner.value}&lt;3</p>`);
    expect(escapeHtml(evil)).toBe(escaped);
  });

  it("leaves out null, undefined and false", () => {
    expect(html`<p>${null}${undefined}${false}${0}</p>`.value).toBe("<p>0</p>");
  });

  it("turns line breaks into <br> after escaping", () => {
    expect(lines("a<b\r\nc\nd").value).toBe("a&lt;b<br>c<br>d");
  });
});

describe("css", () => {
  it("merges styles, later ones winning, and skips unset values", () => {
    expect(css({ fontSize: "15px", margin: 0 }, { margin: "4px", color: undefined })).toBe("font-size:15px;margin:4px");
  });
});

describe("formatAddress", () => {
  it("quotes and escapes the display name and never breaks the line", () => {
    expect(formatAddress({ name: 'Say "hi" \\ Co\r\nBcc: x@y', email: "a@b.test" })).toBe(
      '"Say \\"hi\\" \\\\ Co Bcc: x@y" <a@b.test>'
    );
    expect(formatAddress({ name: " ", email: "a@b.test" })).toBe("a@b.test");
  });
});

describe("uniqueEmails", () => {
  it("drops repeats and the excluded address, whatever their case", () => {
    expect(uniqueEmails(["a@x.test", "A@X.test", "b@x.test", "To@x.test"], "to@X.test")).toEqual(["a@x.test", "b@x.test"]);
  });
});

describe("plainText", () => {
  it("separates blocks by one blank line and drops empty ones", () => {
    expect(plainText(["a", null, ["b", null, "c"], "  ", ["", null], "d\r\ne"])).toBe("a\n\nb\nc\n\nd\ne\n");
  });
});
