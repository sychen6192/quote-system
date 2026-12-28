import {
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  countPoints,
  isBlankSignature,
  signaturePath,
  signatureViewBox,
} from "@/lib/signature";

const line = [10, 100, 200, 120];

describe("isBlankSignature", () => {
  it.each([
    ["nothing", null],
    ["no strokes", { strokes: [] }],
    ["a tap", { strokes: [[50, 50]] }],
    ["a jittery tap", { strokes: [[50, 50, 58, 55], [52, 60]] }],
  ])("is true for %s", (_name, signature) => expect(isBlankSignature(signature)).toBe(true));

  it("is false for a stroke that goes somewhere, in either direction", () => {
    expect(isBlankSignature({ strokes: [line] })).toBe(false);
    expect(isBlankSignature({ strokes: [[50, 50, 50, 62]] })).toBe(false);
  });
});

describe("signaturePath", () => {
  it("draws a dot, a straight line and a curve through the middles", () => {
    expect(signaturePath({ strokes: [[5, 6]] })).toBe("M5 6l0.1 0");
    expect(signaturePath({ strokes: [[0, 0, 10, 20]] })).toBe("M0 0L10 20");
    expect(signaturePath({ strokes: [[0, 0, 10, 0, 20, 10]] })).toBe("M0 0Q10 0 15 5L20 10");
  });

  it("starts a new subpath for every stroke and skips empty ones", () => {
    expect(signaturePath({ strokes: [[0, 0, 1, 1], [], [2, 2, 3, 3]] })).toBe("M0 0L1 1M2 2L3 3");
  });
});

describe("signatureViewBox", () => {
  const box = (strokes: number[][]) => signatureViewBox({ strokes }).split(" ").map(Number);

  it("crops to the ink with some room around it", () => {
    const [x, y, width, height] = box([[100, 50, 500, 200]]);
    expect([x, y, x + width, y + height]).toEqual([92, 42, 508, 208]);
  });

  it("does not blow up a tiny signature: it stays in the middle of a larger view", () => {
    const [x, y, width, height] = box([[300, 100, 320, 110]]);
    expect(width).toBeGreaterThanOrEqual(200);
    expect(x + width / 2).toBe(310);
    expect(y + height / 2).toBe(105);
  });

  it("falls back to the whole field", () => {
    expect(box([])).toEqual([-8, -8, SIGNATURE_WIDTH + 16, SIGNATURE_HEIGHT + 16]);
  });
});

it("countPoints counts pairs", () => {
  expect(countPoints([line, [1, 2]])).toBe(3);
});
