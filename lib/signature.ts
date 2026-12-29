// A drawn signature, kept as strokes rather than as an image: a few kilobytes,
// sharp at any size on paper, and nothing for the server to decode but whole
// numbers. Pure and client-safe.

/** The field it is drawn in, whatever its size on screen. */
export const SIGNATURE_WIDTH = 600;
export const SIGNATURE_HEIGHT = 240;
export const MAX_SIGNATURE_STROKES = 200;
export const MAX_SIGNATURE_POINTS = 6000;

/** x0, y0, x1, y1, … in whole units of the field. */
export type Stroke = number[];
export type Signature = { strokes: Stroke[] };

/** Smaller than this in both directions is a stray touch, not a signature. */
const MIN_INK = 12;
const PADDING = 8;
// A small signature is enlarged to fill the box it is shown in, up to this.
const MIN_VIEW_WIDTH = 240;
const MIN_VIEW_HEIGHT = 80;

type Box = { x: number; y: number; width: number; height: number };

function inkBox({ strokes }: Signature): Box | null {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const stroke of strokes) {
    for (let i = 0; i + 1 < stroke.length; i += 2) {
      left = Math.min(left, stroke[i]);
      right = Math.max(right, stroke[i]);
      top = Math.min(top, stroke[i + 1]);
      bottom = Math.max(bottom, stroke[i + 1]);
    }
  }
  return left === Infinity ? null : { x: left, y: top, width: right - left, height: bottom - top };
}

export function isBlankSignature(signature: Signature | null | undefined): boolean {
  const box = signature ? inkBox(signature) : null;
  return !box || (box.width < MIN_INK && box.height < MIN_INK);
}

export function countPoints(strokes: readonly Stroke[]): number {
  return strokes.reduce((sum, stroke) => sum + stroke.length / 2, 0);
}

/** SVG path data: each stroke runs smoothly through the middles of its segments. */
export function signaturePath({ strokes }: Signature): string {
  return strokes
    .filter((stroke) => stroke.length >= 2)
    .map((stroke) => {
      const point = (i: number) => `${stroke[2 * i]} ${stroke[2 * i + 1]}`;
      const middle = (i: number) =>
        `${(stroke[2 * i] + stroke[2 * i + 2]) / 2} ${(stroke[2 * i + 1] + stroke[2 * i + 3]) / 2}`;
      const last = Math.floor(stroke.length / 2) - 1;
      // Round line caps turn a line this short into a dot.
      if (last === 0) return `M${point(0)}l0.1 0`;
      let path = `M${point(0)}`;
      for (let i = 1; i < last; i++) path += `Q${point(i)} ${middle(i)}`;
      return `${path}L${point(last)}`;
    })
    .join("");
}

/** The part of the field that holds the ink, for an SVG viewBox. */
export function signatureViewBox(signature: Signature): string {
  const box = inkBox(signature) ?? { x: 0, y: 0, width: SIGNATURE_WIDTH, height: SIGNATURE_HEIGHT };
  const width = Math.max(box.width + 2 * PADDING, MIN_VIEW_WIDTH);
  const height = Math.max(box.height + 2 * PADDING, MIN_VIEW_HEIGHT);
  const x = box.x - (width - box.width) / 2;
  const y = box.y - (height - box.height) / 2;
  return `${x} ${y} ${width} ${height}`;
}
