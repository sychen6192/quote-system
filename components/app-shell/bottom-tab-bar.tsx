"use client";

import { useState } from "react";
import { MoreHorizontal, Plus, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/navigation";
import { useViewer } from "@/components/providers/viewer-provider";
import { Sheet, SheetContent, SheetHandle, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { NEW_QUOTE_HREF, TAB_ITEMS, isNavActive, moreItems, type NavItem } from "./nav-config";
import { NAV_ICONS } from "./nav-icons";

const tabClass = (active: boolean) =>
  cn(
    "group flex h-full w-full min-w-0 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium leading-none transition-colors",
    active ? "text-primary" : "text-muted-foreground hover:text-foreground"
  );

function TabContent({ icon: Icon, label, active }: { icon: LucideIcon; label: string; active: boolean }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "flex h-7 w-12 items-center justify-center rounded-full transition-colors",
          active ? "bg-primary/10" : "group-hover:bg-muted"
        )}
      >
        <Icon className="size-5" strokeWidth={active ? 2.25 : 2} />
      </span>
      <span className="max-w-full truncate px-0.5">{label}</span>
    </>
  );
}

function TabLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const t = useTranslations("Nav");
  const active = isNavActive(item.href, pathname);
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className={tabClass(active)}>
      <TabContent icon={NAV_ICONS[item.key]} label={t(`short.${item.key}`)} active={active} />
    </Link>
  );
}

/** The last tab: the sections without one of their own. */
function MoreTab({ items, pathname }: { items: readonly NavItem[]; pathname: string }) {
  const t = useTranslations("Nav");
  const tUi = useTranslations("UI");
  const [open, setOpen] = useState(false);
  const active = items.some((item) => isNavActive(item.href, pathname));
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button type="button" aria-current={active ? "true" : undefined} className={tabClass(active)}>
          <TabContent icon={MoreHorizontal} label={t("short.more")} active={active} />
        </button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        closeLabel={tUi("close")}
        className="gap-0 px-3 pt-3 pb-safe-4 md:hidden"
      >
        <SheetHandle className="mb-3 mt-0" />
        <SheetTitle className="px-3 pb-2 text-base">{t("short.more")}</SheetTitle>
        <ul className="space-y-0.5">
          {items.map((item) => {
            const current = isNavActive(item.href, pathname);
            const Icon = NAV_ICONS[item.key];
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={current ? "page" : undefined}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex min-h-12 items-center gap-3 rounded-lg px-3 text-[15px] font-medium transition-colors hover:bg-muted active:bg-muted [&_svg]:size-5 [&_svg]:shrink-0",
                    current ? "text-primary" : "[&_svg]:text-muted-foreground"
                  )}
                >
                  <Icon aria-hidden="true" />
                  {t(item.key)}
                </Link>
              </li>
            );
          })}
        </ul>
      </SheetContent>
    </Sheet>
  );
}

/** Phone navigation: four tabs around a prominent "new quote" button. */
export function BottomTabBar() {
  const t = useTranslations("Nav");
  const pathname = usePathname();
  const { isAdmin } = useViewer();
  const creating = isNavActive(NEW_QUOTE_HREF, pathname);
  const [first, second, third] = TAB_ITEMS;

  return (
    <nav
      aria-label={t("mainNavigation")}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-safe backdrop-blur-md supports-[backdrop-filter]:bg-background/90 md:hidden print:hidden"
    >
      <ul className="mx-auto grid h-16 max-w-lg grid-cols-5 items-stretch pl-safe-1 pr-safe-1">
        <li className="min-w-0">
          <TabLink item={first} pathname={pathname} />
        </li>
        <li className="min-w-0">
          <TabLink item={second} pathname={pathname} />
        </li>
        <li className="flex min-w-0 justify-center">
          <Link
            href={NEW_QUOTE_HREF}
            aria-current={creating ? "page" : undefined}
            className="group flex flex-col items-center justify-end gap-1 pb-2 text-[11px] font-medium leading-none text-foreground"
          >
            <span
              aria-hidden="true"
              className="-mt-6 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-elevated ring-4 ring-background transition-transform group-hover:bg-primary/90 group-active:scale-95"
            >
              <Plus className="size-7" strokeWidth={2.5} />
            </span>
            <span className="sr-only">{t("newQuote")}</span>
            <span aria-hidden="true">{t("short.new")}</span>
          </Link>
        </li>
        <li className="min-w-0">
          <TabLink item={third} pathname={pathname} />
        </li>
        <li className="min-w-0">
          <MoreTab items={moreItems(isAdmin)} pathname={pathname} />
        </li>
      </ul>
    </nav>
  );
}
