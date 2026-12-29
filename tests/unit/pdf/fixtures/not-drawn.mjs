// node not-drawn.mjs <font file>...: prints which characters of the text on stdin none of the fonts can draw, as JSON.
// A process of its own: fontkit is an ES module from version 3 on, which Jest cannot load.
import { readFileSync } from "node:fs";
import * as fontkit from "fontkit";

const fonts = process.argv.slice(2).map((file) => fontkit.openSync(file));
const characters = [...new Set(readFileSync(0, "utf8"))];
const drawn = (char) => fonts.some((font) => font.hasGlyphForCodePoint(char.codePointAt(0)));
process.stdout.write(JSON.stringify(characters.filter((char) => !drawn(char))));
