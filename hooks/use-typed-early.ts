import { useEffect, useState, type RefObject } from "react";
import type { FieldValues, Path, PathValue, UseFormSetValue } from "react-hook-form";
import { useMounted } from "@/hooks/use-mounted";

const TYPED = new Set(["text", "textarea", "date", "email", "tel", "url", "search", "number", "password"]);
const sameLineBreaks = (text: string) => text.replace(/\r\n?/g, "\n");

/**
 * React puts the text it was sent back into a text area as it takes over
 * (unlike an input), so what is in there has to be read while it renders.
 * Each text is handed out once: later on the form knows better.
 */
function createTextAreaReader(): (field: Element) => string | undefined {
  const fields = typeof document === "undefined" ? [] : document.querySelectorAll("textarea");
  const texts = new Map<Element, string>(Array.from(fields, (field) => [field, field.value]));
  return (field) => {
    const text = texts.get(field);
    texts.delete(field);
    return text;
  };
}

/**
 * On a slow connection people type before the page's scripts are there, and
 * browsers fill a page in again that is gone back to. React leaves that on
 * screen when it takes over but tells nobody, so the form would save what it
 * was loaded with. This hands it to the form, then calls `onTyped` for what
 * else a change of that field does.
 */
export function useTypedEarly<T extends FieldValues>(
  { setValue }: { setValue: UseFormSetValue<T> },
  formRef: RefObject<HTMLFormElement | null>,
  onTyped?: (name: Path<T>, value: string) => void
): void {
  // On the server and as React takes over, not on a page that was gone to in the app.
  const isFirst = !useMounted();
  const [textBefore] = useState(() => (isFirst ? createTextAreaReader() : () => undefined));
  useEffect(() => {
    for (const field of formRef.current?.elements ?? []) {
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) continue;
      if (!field.name || !TYPED.has(field.type)) continue;
      const value = textBefore(field) ?? field.value;
      // The attribute holds what the server sent.
      if (sameLineBreaks(value) === sameLineBreaks(field.defaultValue)) continue;
      const name = field.name as Path<T>;
      setValue(name, value as PathValue<T, Path<T>>, { shouldDirty: true });
      onTyped?.(name, value);
    }
  }, [setValue, formRef, onTyped, textBefore]);
}
