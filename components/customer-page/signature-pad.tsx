"use client";

import { useRef, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import {
  MAX_SIGNATURE_POINTS,
  MAX_SIGNATURE_STROKES,
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  countPoints,
  signaturePath,
  type Stroke,
} from "@/lib/signature";
import { cn } from "@/lib/utils";

/** Closer than this to the last point adds nothing but bytes. */
const MIN_DISTANCE = 3;

function clamp(value: number, max: number): number {
  return Math.min(max, Math.max(0, Math.round(value)));
}

/** A field to sign in with a finger, a pen or the mouse. */
export function SignaturePad({
  strokes,
  onChange,
  labelId,
  disabled = false,
}: {
  strokes: Stroke[];
  onChange: (update: (strokes: Stroke[]) => Stroke[]) => void;
  labelId: string;
  disabled?: boolean;
}) {
  const t = useTranslations("CustomerPage.accept");
  const pointer = useRef<number | null>(null);

  const pointsOf = (event: PointerEvent<SVGSVGElement>): [number, number][] => {
    const box = event.currentTarget.getBoundingClientRect();
    // Browsers bundle fast movements into one event: all of them, or the curve gets corners.
    const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
    return (moves.length ? moves : [event]).map(({ clientX, clientY }) => [
      clamp(((clientX - box.left) / box.width) * SIGNATURE_WIDTH, SIGNATURE_WIDTH),
      clamp(((clientY - box.top) / box.height) * SIGNATURE_HEIGHT, SIGNATURE_HEIGHT),
    ]);
  };

  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || pointer.current !== null || event.button !== 0) return;
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    const [first] = pointsOf(event);
    onChange((current) => (current.length < MAX_SIGNATURE_STROKES ? [...current, [...first]] : current));
  };

  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (pointer.current !== event.pointerId) return;
    const points = pointsOf(event);
    onChange((current) => {
      const stroke = [...(current.at(-1) ?? [])];
      let room = MAX_SIGNATURE_POINTS - countPoints(current);
      for (const [x, y] of points) {
        const near = Math.hypot(x - stroke[stroke.length - 2], y - stroke[stroke.length - 1]) < MIN_DISTANCE;
        if (near || room <= 0) continue;
        stroke.push(x, y);
        room -= 1;
      }
      return [...current.slice(0, -1), stroke];
    });
  };

  const end = (event: PointerEvent<SVGSVGElement>) => {
    if (pointer.current === event.pointerId) pointer.current = null;
  };

  return (
    // Paper in both themes: the ink is dark on the document too.
    <div className="relative overflow-hidden rounded-lg border border-input bg-paper text-paper-foreground">
      {strokes.length === 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-500"
        >
          {t("signHere")}
        </span>
      ) : null}
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-6 bottom-[22%] h-px bg-slate-300" />
      <svg
        role="img"
        aria-labelledby={labelId}
        viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        // The finger draws instead of scrolling the dialog.
        className={cn("relative block w-full touch-none select-none", disabled ? "opacity-60" : "cursor-crosshair")}
        style={{ aspectRatio: `${SIGNATURE_WIDTH} / ${SIGNATURE_HEIGHT}` }}
      >
        <path d={signaturePath({ strokes })} />
      </svg>
    </div>
  );
}
