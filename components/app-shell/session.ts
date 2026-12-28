"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { thrownReason } from "./thrown-reason";

const reloadSoon = () => void window.setTimeout(() => window.location.reload(), 1200);

export type Session = {
  /** An action answered UNAUTHORIZED: on a reload the proxy redirects to the sign-in page (with ?next= back here). */
  sessionExpired: () => void;
  /** For the `catch` around an action: says what is wrong, and reloads the page where only that helps. */
  actionThrew: (error: unknown) => Promise<void>;
};

/** `beforeReload`: lets the page go without asking about unsaved changes. */
export function useSession(beforeReload?: () => void): Session {
  const t = useTranslations("Common");
  return useMemo(() => {
    const sessionExpired = () => {
      beforeReload?.();
      toast.error(t("sessionExpired"), { id: "session" });
      reloadSoon();
    };
    const actionThrew = async (error: unknown) => {
      console.error(error);
      const reason = await thrownReason(error);
      if (reason === "expired") return sessionExpired();
      if (reason === "unreachable") return void toast.error(t("unreachable"), { id: "session" });
      beforeReload?.();
      toast.info(t("updated"), { id: "session" });
      reloadSoon();
    };
    return { sessionExpired, actionThrew };
  }, [beforeReload, t]);
}
