import { toFieldErrors } from "@/lib/schemas/quote";
import {
  MAX_ANSWER_BYTES,
  MAX_ANSWER_COMMENT_LENGTH,
  MAX_SIGNER_NAME_LENGTH,
  quoteAnswerSchema,
} from "@/lib/schemas/quote-answer";
import { MAX_SIGNATURE_POINTS, MAX_SIGNATURE_STROKES, SIGNATURE_HEIGHT, SIGNATURE_WIDTH } from "@/lib/signature";

const drawn = { strokes: [[10, 10, 200, 90]] };
const accept = { decision: "accepted", name: "林佳蓉", version: "v1" };

const parse = (input: unknown) => quoteAnswerSchema.parse(input);
function errors(input: unknown): Record<string, string[]> {
  const result = quoteAnswerSchema.safeParse(input);
  if (result.success) throw new Error("expected a validation error");
  return toFieldErrors(result.error);
}

describe("quoteAnswerSchema", () => {
  it("takes a name with or without a signature", () => {
    expect(parse({ ...accept, name: "  林佳蓉 ", signature: drawn })).toEqual({
      decision: "accepted",
      name: "林佳蓉",
      comment: null,
      signature: drawn,
      version: "v1",
    });
    expect(parse(accept).signature).toBeNull();
    // a stray touch is not a signature
    expect(parse({ ...accept, signature: { strokes: [[5, 5]] } }).signature).toBeNull();
  });

  it.each([undefined, null, "", "   "])("does not accept without a name (%p)", (name) => {
    expect(errors({ ...accept, name })).toEqual({ name: ["required"] });
  });

  it("needs nothing to decline, and keeps the reason's lines", () => {
    expect(parse({ decision: "declined", version: "v1" })).toMatchObject({ name: null, comment: null });
    expect(parse({ decision: "declined", comment: " too\r\nexpensive ", version: "v1" }).comment).toBe("too\nexpensive");
    // nobody signs a refusal
    expect(parse({ decision: "declined", signature: drawn, version: "v1" }).signature).toBeNull();
  });

  it("limits text", () => {
    expect(errors({ ...accept, name: "x".repeat(MAX_SIGNER_NAME_LENGTH + 1) })).toEqual({ name: ["tooLong"] });
    expect(errors({ ...accept, comment: "x".repeat(MAX_ANSWER_COMMENT_LENGTH + 1) })).toEqual({ comment: ["tooLong"] });
    expect(errors({ ...accept, name: "a\nb" })).toEqual({ name: ["invalidText"] });
    expect(errors({ ...accept, name: "a\u0000b" })).toEqual({ name: ["invalidText"] });
    expect(errors({ ...accept, comment: 5 })).toEqual({ comment: ["invalidText"] });
  });

  it.each([
    ["an odd number of coordinates", [[1, 2, 3]]],
    ["an empty stroke", [[]]],
    ["fractions", [[1.5, 2]]],
    ["negative numbers", [[-1, 2]]],
    ["points right of the field", [[SIGNATURE_WIDTH + 1, 2]]],
    ["points below the field", [[2, SIGNATURE_HEIGHT + 1]]],
    ["text", [["1", "2"]]],
    ["too many strokes", Array.from({ length: MAX_SIGNATURE_STROKES + 1 }, () => [1, 2])],
    ["too many points", [Array.from({ length: 2 * (MAX_SIGNATURE_POINTS + 1) }, () => 1)]],
  ])("refuses a signature with %s", (_name, strokes) => {
    expect(quoteAnswerSchema.safeParse({ ...accept, signature: { strokes } }).success).toBe(false);
  });

  it("allows the largest signature within the size of a request", () => {
    const strokes = Array.from({ length: MAX_SIGNATURE_STROKES }, () =>
      Array.from({ length: (2 * MAX_SIGNATURE_POINTS) / MAX_SIGNATURE_STROKES }, (_, i) => 100 + i)
    );
    const answer = { ...accept, comment: "字".repeat(MAX_ANSWER_COMMENT_LENGTH), signature: { strokes } };
    expect(parse(answer).signature?.strokes).toHaveLength(MAX_SIGNATURE_STROKES);
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThan(MAX_ANSWER_BYTES);
  });

  it.each([undefined, null, [], "accepted", { decision: "maybe", version: "v1" }, { decision: "accepted", name: "A" }])(
    "refuses %p",
    (input) => expect(quoteAnswerSchema.safeParse(input).success).toBe(false)
  );
});
