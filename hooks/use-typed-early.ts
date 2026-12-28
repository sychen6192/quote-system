import { useEffect, type RefObject } from "react";
import type { FieldValues, Path, PathValue, UseFormSetValue } from "react-hook-form";

const TYPED = new Set(["text", "textarea", "date", "email", "tel", "url", "search", "number", "password"]);
const sameLineBreaks = (text: string) => text.replace(/\r\n?/g, "\n");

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
  useEffect(() => {
    for (const field of formRef.current?.elements ?? []) {
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) continue;
      if (!field.name || !TYPED.has(field.type)) continue;
      // The attribute holds what the server sent.
      if (sameLineBreaks(field.value) === sameLineBreaks(field.defaultValue)) continue;
      const name = field.name as Path<T>;
      setValue(name, field.value as PathValue<T, Path<T>>, { shouldDirty: true });
      onTyped?.(name, field.value);
    }
  }, [setValue, formRef, onTyped]);
}
