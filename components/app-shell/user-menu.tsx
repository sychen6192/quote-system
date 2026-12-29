"use client";

import { useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CircleUser, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PWA_LOGOUT_EVENT } from "@/lib/pwa/platform";
import { Link } from "@/navigation";
import { ACCOUNT_HREF } from "./nav-config";

/** Who is signed in, their account page and signing out. */
export function UserMenu({ user }: { user: { name: string; email: string } }) {
  const t = useTranslations("Nav");
  const tAuth = useTranslations("Auth");
  const locale = useLocale();
  const logoutForm = useRef<HTMLFormElement>(null);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            aria-label={t("userMenu", { name: user.name })}
            className="h-11 max-w-44 gap-2 px-3 text-muted-foreground hover:text-foreground md:h-9 md:px-2.5"
          >
            <CircleUser aria-hidden="true" />
            <span className="hidden truncate lg:inline">{user.name}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="space-y-0.5">
            <span className="block truncate">{user.name}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild className="gap-2 py-2">
            <Link href={ACCOUNT_HREF}>
              <CircleUser aria-hidden="true" />
              {t("account")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            className="gap-2 py-2"
            onSelect={() => {
              // PwaRoot drops the service worker's caches on a shared device.
              window.dispatchEvent(new Event(PWA_LOGOUT_EVENT));
              logoutForm.current?.submit();
            }}
          >
            <LogOut aria-hidden="true" />
            {tAuth("logout")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Outside the menu, which is gone by the time the form is sent. */}
      <form ref={logoutForm} method="post" action="/api/auth/logout" hidden>
        <input type="hidden" name="locale" value={locale} />
      </form>
    </>
  );
}
