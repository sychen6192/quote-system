"use client";

import { toast } from "sonner";

/**
 * Copies text to the clipboard. navigator.clipboard only exists in secure
 * contexts, and self-hosted installs are often opened over plain-HTTP LAN
 * addresses, where the legacy execCommand still works.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  const focused = document.activeElement as HTMLElement | null;
  // Inside the open menu / sheet: its focus trap would pull focus back from the body.
  const host = focused?.closest<HTMLElement>('[role="menu"], [role="dialog"]') ?? document.body;
  host.appendChild(area);
  area.focus({ preventScroll: true });
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    focused?.focus?.();
  }
}

/** Resolves to whether it was copied. */
export async function copyWithToast(text: string, success: string, failure: string): Promise<boolean> {
  const copied = await copyText(text);
  if (copied) toast.success(success);
  else toast.error(failure);
  return copied;
}
