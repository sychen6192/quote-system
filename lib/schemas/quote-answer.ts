// What a customer sends from their quote page. Messages are keys of the
// "Validation" namespace.
import { z } from "zod";
import {
  MAX_SIGNATURE_POINTS,
  MAX_SIGNATURE_STROKES,
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  countPoints,
  isBlankSignature,
} from "@/lib/signature";

export const MAX_SIGNER_NAME_LENGTH = 100;
export const MAX_ANSWER_COMMENT_LENGTH = 1000;
/** A full signature is about 50 KB as JSON. */
export const MAX_ANSWER_BYTES = 100_000;

const SINGLE_LINE_FORBIDDEN = /[\u0000-\u001f\u007f]/;
const MULTI_LINE_FORBIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f]/;

const text = (max: number, forbidden: RegExp) =>
  z
    .string({ error: "invalidText" })
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .pipe(z.string().max(max, "tooLong").refine((value) => !forbidden.test(value), "invalidText"))
    .nullish()
    .transform((value) => value || null);

const strokeSchema = z
  .array(z.number().int().min(0).max(SIGNATURE_WIDTH), { error: "invalidValue" })
  .min(2, "invalidValue")
  .refine((stroke) => stroke.length % 2 === 0, "invalidValue")
  .refine((stroke) => stroke.every((value, i) => i % 2 === 0 || value <= SIGNATURE_HEIGHT), "invalidValue");

const signatureSchema = z
  .object({ strokes: z.array(strokeSchema).max(MAX_SIGNATURE_STROKES, "invalidValue") }, { error: "invalidValue" })
  .refine(({ strokes }) => countPoints(strokes) <= MAX_SIGNATURE_POINTS, "invalidValue");

export const quoteAnswerSchema = z
  .object(
    {
      decision: z.enum(["accepted", "declined"], { error: "invalidValue" }),
      name: text(MAX_SIGNER_NAME_LENGTH, SINGLE_LINE_FORBIDDEN),
      comment: text(MAX_ANSWER_COMMENT_LENGTH, MULTI_LINE_FORBIDDEN),
      signature: signatureSchema.nullish(),
      /** quoteContentVersion of what they were shown (services/quote-links) */
      version: z.string({ error: "invalidValue" }).max(100, "invalidValue"),
    },
    { error: "invalidValue" }
  )
  .superRefine(({ decision, name }, ctx) => {
    if (decision === "accepted" && !name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "required" });
    }
  })
  .transform((answer) => ({
    ...answer,
    signature:
      answer.decision === "accepted" && answer.signature && !isBlankSignature(answer.signature)
        ? answer.signature
        : null,
  }));

export type QuoteAnswer = z.output<typeof quoteAnswerSchema>;
export type QuoteAnswerInput = z.input<typeof quoteAnswerSchema>;
