// HTML for emails, without a renderer. `html` is a tagged template that
// escapes every interpolated value unless it came from `html` itself, so text
// from a quote or a settings field can never become markup. Pure.

export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

export type HtmlChild =
  | SafeHtml
  | string
  | number
  | null
  | undefined
  | false
  | readonly HtmlChild[];

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Safe in text and in double- or single-quoted attributes. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function toHtml(child: HtmlChild): string {
  if (child === null || child === undefined || child === false) return "";
  if (child instanceof SafeHtml) return child.value;
  if (typeof child === "string") return escapeHtml(child);
  if (typeof child === "number") return String(child);
  return child.map(toHtml).join("");
}

export function html(strings: TemplateStringsArray, ...children: HtmlChild[]): SafeHtml {
  let out = strings[0];
  children.forEach((child, i) => {
    out += toHtml(child) + strings[i + 1];
  });
  return new SafeHtml(out);
}

/** Line breaks as <br>: white-space is unreliable in email clients. */
export function lines(text: string): SafeHtml {
  return new SafeHtml(text.split(/\r?\n/).map(escapeHtml).join("<br>"));
}

export type EmailStyle = Record<string, string | number | null | undefined>;

/** Inline style text: `{ fontSize: "15px" }` → `font-size:15px`. */
export function css(...styles: EmailStyle[]): string {
  return Object.entries(Object.assign({}, ...styles) as EmailStyle)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${value}`)
    .join(";");
}
