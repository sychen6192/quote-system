"use client";

import { useEffect } from "react";

/** Reports once per tab that the customer opened their page. */
export function ViewBeacon({ token }: { token: string }) {
  useEffect(() => {
    const key = `qs:viewed:${token}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      // storage blocked: every load counts
    }
    fetch(`/api/q/${token}/view`, { method: "POST", keepalive: true }).catch(() => undefined);
  }, [token]);
  return null;
}
