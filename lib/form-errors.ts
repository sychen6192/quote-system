import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

/**
 * Puts a server action's field errors ({ email: ["emailTaken"] }) on the
 * form's fields and focuses the first; false when none of them belong to it.
 */
export function applyFieldErrors<T extends FieldValues>(
  form: UseFormReturn<T>,
  fieldErrors: Record<string, string[] | undefined>
): boolean {
  let applied = false;
  for (const name of Object.keys(form.getValues())) {
    const message = fieldErrors[name]?.[0];
    if (!message) continue;
    form.setError(name as Path<T>, { type: "server", message }, { shouldFocus: !applied });
    applied = true;
  }
  return applied;
}
