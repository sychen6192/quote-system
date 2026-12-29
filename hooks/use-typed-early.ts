import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { FieldValues, Path, PathValue, UseFormReturn } from "react-hook-form";
import { useMounted } from "@/hooks/use-mounted";

const TYPED = new Set(["text", "textarea", "date", "email", "tel", "url", "search", "number", "password"]);
const sameLineBreaks = (text: string) => text.replace(/\r\n?/g, "\n");

/** Whether a field has what the server sent, which stays in its attribute (or in the text area). */
const isUntouched = (field: HTMLInputElement | HTMLTextAreaElement) =>
  sameLineBreaks(field.value) === sameLineBreaks(field.defaultValue);

// As React takes over, it puts the text it was sent back into each text area
// (unlike an input), and the cursor goes to the start or the end. So what they
// have is noted while the page renders and when the cursor moves, and put back
// afterwards. Not in a state: a key that is pressed meanwhile makes React start
// over, with the text areas as it left them.
const before = new WeakMap<HTMLTextAreaElement, { text: string; selection: [start: number, end: number] | null }>();

const isAsReactLeavesIt = (area: HTMLTextAreaElement) =>
  isUntouched(area) &&
  area.selectionStart === area.selectionEnd &&
  [0, area.value.length].includes(area.selectionEnd);

function note(area: HTMLTextAreaElement): void {
  if (before.has(area) && isAsReactLeavesIt(area)) return;
  const isActive = area === document.activeElement;
  before.set(area, { text: area.value, selection: isActive ? [area.selectionStart, area.selectionEnd] : null });
}

if (typeof document !== "undefined") {
  document.addEventListener("selectionchange", () => {
    const area = document.activeElement;
    if (area instanceof HTMLTextAreaElement && before.has(area)) note(area);
  });
}

function putTextAreasBack(form: HTMLFormElement | null): void {
  for (const area of form?.querySelectorAll("textarea") ?? []) {
    const had = before.get(area);
    before.delete(area);
    if (!had || !isAsReactLeavesIt(area)) continue;
    area.value = had.text;
    if (had.selection && area === document.activeElement) area.setSelectionRange(...had.selection);
  }
}

/**
 * On a slow connection people type before the page's scripts are there. React
 * leaves that on screen when it takes over but tells nobody, so the form would
 * save what it was loaded with. This hands it to the form, then calls
 * `onTyped` for what else a change of that field does.
 *
 * The form needs autoComplete="off". Otherwise the browser fills a page that is
 * gone back to in again, text areas also when nobody typed into them, and what
 * they had then would replace what was saved since. (On a text area itself it
 * is not enough for Safari.)
 */
export function useTypedEarly<T extends FieldValues>(
  { setValue, getValues }: Pick<UseFormReturn<T>, "setValue" | "getValues">,
  formRef: RefObject<HTMLFormElement | null>,
  onTyped?: (name: Path<T>, value: string) => void
): void {
  const typed = useRef<Path<T>[]>([]);
  // Not on a page that was gone to in the app.
  const isTakingOver = !useMounted();
  if (isTakingOver && typeof document !== "undefined") document.querySelectorAll("textarea").forEach(note);
  // At once: whatever is rendered next has it, and the next key comes after it.
  useLayoutEffect(() => {
    putTextAreasBack(formRef.current);
    for (const field of formRef.current?.elements ?? []) {
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) continue;
      if (!field.name || !TYPED.has(field.type) || isUntouched(field)) continue;
      const name = field.name as Path<T>;
      typed.current.push(name);
      setValue(name, field.value as PathValue<T, Path<T>>, { shouldDirty: true });
      onTyped?.(name, field.value);
    }
  }, [setValue, formRef, onTyped]);
  // Again once the form's own effects have run: before, it takes itself for unchanged.
  useEffect(() => {
    for (const name of typed.current.splice(0)) setValue(name, getValues(name), { shouldDirty: true });
  }, [setValue, getValues]);
}
