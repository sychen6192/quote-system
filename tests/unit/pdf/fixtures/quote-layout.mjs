// Lays out the quote on stdin (the props of QuotePDFDocument) with the real
// react-pdf (an ES module, which Jest cannot load) and prints every text as
// { lines: [{ text, width, fonts }], left, width }: its lines and its box, in
// points.
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { pdf } from "@react-pdf/renderer";
import { cloneElement } from "react";
import ts from "typescript";

// Runs the repository's TypeScript as it is, "@/…" included.
const ROOT = new URL("../../../../", import.meta.url);
const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return next(new URL("tests/mocks/empty.js", ROOT).href, context);
    const base = specifier.startsWith("@/") ? new URL(specifier.slice(2), ROOT) : /^\.\.?\//.test(specifier) && new URL(specifier, context.parentURL);
    const url = base && [".ts", ".tsx"].map((extension) => base.href + extension).find((file) => existsSync(new URL(file)));
    return url ? { url, format: "module", shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    if (!/\.tsx?$/.test(url)) return next(url, context);
    const source = ts.transpileModule(readFileSync(new URL(url), "utf8"), { compilerOptions }).outputText;
    return { format: "module", source, shortCircuit: true };
  },
});
const { QuotePDFDocument } = await import("@/components/pdf/QuotePDFDocument");
const { loadPdfGlyphs, registerPdfFonts } = await import("@/lib/pdf/fonts");
const { printable } = await import("@/lib/pdf/printable");

registerPdfFonts();
const texts = [];
function collect(node, parentLeft) {
  const { left = 0, width, paddingLeft, paddingRight } = node.box ?? {};
  if (node.lines?.length) {
    const lines = node.lines.map(({ string, runs }) => {
      const text = string.trimEnd();
      const advances = runs.flatMap((run) => run.positions.map(({ xAdvance }) => xAdvance));
      // The space a line was broken at is still there, past the box.
      const width = advances.slice(0, advances.length - (string.length - text.length)).reduce((a, b) => a + b, 0);
      return { text, width, fonts: runs.map((run) => run.attributes.font[0].fullName) };
    });
    texts.push({ lines, left: parentLeft + left, width: width - paddingLeft - paddingRight });
  }
  for (const child of node.children ?? []) collect(child, parentLeft + left);
}
const quote = QuotePDFDocument(printable(JSON.parse(readFileSync(0, "utf8")), await loadPdfGlyphs()));
const onRender = (result) => result._INTERNAL__LAYOUT__DATA_.children.forEach((page) => collect(page, 0));
await pdf(cloneElement(quote, { onRender })).toBuffer();
process.stdout.write(JSON.stringify(texts));
