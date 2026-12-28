"use client";

import { useEffect, useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { createPasswordLink, deleteUser, updateUser, type PasswordLink } from "@/actions/users";
import type { ActionFailure } from "@/actions/types";
import { formatIsoDate } from "@/components/app-shell/format";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ACTION_TOAST_DURATION_MS } from "@/components/ui/toast-layer";
import { cn } from "@/lib/utils";
import type { UserListItem } from "@/services/users";
import { useSettingsPage } from "./settings-context";
import { SectionHeading, SettingsCard } from "./settings-form";
import { FirstAccountDialog, PasswordLinkDialog, UserDialog } from "./user-dialogs";

export function UsersSection() {
  const t = useTranslations("Settings.users");
  const headingId = useId();
  const { data } = useSettingsPage();
  return (
    <section aria-labelledby={headingId} className="space-y-5">
      <SectionHeading id={headingId} title={t("title")} />
      {data.authMode === "accounts" ? <UserList /> : <StartCard />}
    </section>
  );
}

/** No accounts yet: what changes, and the way in. */
function StartCard() {
  const t = useTranslations("Settings.users");
  const { data } = useSettingsPage();
  const [open, setOpen] = useState(false);
  return (
    <SettingsCard title={t("start")}>
      <p className="max-w-prose text-sm text-muted-foreground">
        {t(data.authMode === "password" ? "introPassword" : "introOff")}
      </p>
      {data.canStoreSecrets ? null : (
        <p className="mt-3 text-sm font-medium text-warning">{t("needsAuthSecret")}</p>
      )}
      <Button className="mt-4 h-11 md:h-9" disabled={!data.canStoreSecrets} onClick={() => setOpen(true)}>
        {t("start")}
      </Button>
      <FirstAccountDialog open={open} onOpenChange={setOpen} />
    </SettingsCard>
  );
}

type OpenDialog =
  | { kind: "add" }
  | { kind: "edit"; user: UserListItem }
  | { kind: "delete"; user: UserListItem }
  | { kind: "link"; name: string; link: PasswordLink };

const LINK_TOAST_ID = "user-link-cancelled";

function UserList() {
  const t = useTranslations("Settings.users");
  const tSettings = useTranslations("Settings");
  const locale = useLocale();
  const router = useRouter();
  const { data, sessionExpired } = useSettingsPage();
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  // Its button opens a dialog of this list, so the message goes when the list does.
  useEffect(() => () => void toast.dismiss(LINK_TOAST_ID), []);

  const report = (result: ActionFailure | { success: false; code: "SELF" }) => {
    if (result.code === "UNAUTHORIZED") sessionExpired();
    else toast.error(t(result.code === "FORBIDDEN" ? "toast.forbidden" : "toast.failed"));
  };

  /** Runs one change to one user; the list then shows what the server has. */
  const run = async (user: UserListItem, work: () => Promise<void>) => {
    if (busy !== null) return;
    setBusy(user.id);
    try {
      await work();
    } catch (error) {
      // The proxy answers 401 once the session is gone, so the action throws.
      console.error(error);
      sessionExpired();
    } finally {
      setBusy(null);
    }
  };

  const setActive = (user: UserListItem, active: boolean) =>
    run(user, async () => {
      const result = await updateUser({ id: user.id, active });
      if (!result.success) return report(result);
      toast.success(t(active ? "toast.activated" : "toast.deactivated", { name: user.name }));
      router.refresh();
    });

  const makeLink = (user: UserListItem) =>
    run(user, async () => {
      const result = await createPasswordLink({ id: user.id, locale });
      if (!result.success) return report(result);
      setDialog({ kind: "link", name: user.name, link: result.link });
    });

  const saved = (user: UserListItem, linkCancelled: boolean) => {
    setDialog(null);
    if (!linkCancelled) return toast.success(t("toast.saved"));
    toast.success(t("toast.linkCancelled"), {
      id: LINK_TOAST_ID,
      duration: ACTION_TOAST_DURATION_MS,
      action: { label: t(user.invited ? "inviteLink" : "resetLink"), onClick: () => void makeLink(user) },
    });
  };

  const remove = (user: UserListItem) =>
    run(user, async () => {
      const result = await deleteUser(user.id);
      if (!result.success) return report(result);
      toast.success(t("toast.deleted", { name: user.name }));
      router.refresh();
    });

  const close = () => setDialog(null);

  return (
    <>
      <section className="rounded-xl border bg-card text-card-foreground shadow-card">
        <div className="flex items-center justify-end border-b px-4 py-3 md:px-6">
          <Button className="h-11 md:h-9" onClick={() => setDialog({ kind: "add" })}>
            {t("add")}
          </Button>
        </div>
        <ul className="divide-y">
          {data.users.map((user) => {
            const self = user.id === data.viewerId;
            return (
              <li
                key={user.id}
                aria-busy={busy === user.id || undefined}
                className="flex items-center gap-3 px-4 py-3 md:px-6"
              >
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      "flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium",
                      !user.active && "text-muted-foreground"
                    )}
                  >
                    <span className="break-words">{user.name}</span>
                    {self ? <Badge variant="secondary">{t("you")}</Badge> : null}
                    {user.active ? null : <Badge variant="outline">{t("inactive")}</Badge>}
                    {user.active && user.invited ? (
                      <Badge variant="outline" className="border-warning/40 text-warning">
                        {t("invited")}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 break-all text-sm text-muted-foreground">{user.email}</p>
                  {user.lastSignInAt ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {t("lastSignIn", { date: formatIsoDate(user.lastSignInAt, locale) })}
                    </p>
                  ) : null}
                </div>
                <span className="shrink-0 text-sm text-muted-foreground">{t(`roles.${user.role}`)}</span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("menu", { name: user.name })}
                      className="size-11 shrink-0 md:size-9"
                    >
                      <MoreHorizontal aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuItem className="py-2" onSelect={() => setDialog({ kind: "edit", user })}>
                      {t("edit")}
                    </DropdownMenuItem>
                    {self ? null : (
                      <>
                        {user.active ? (
                          <DropdownMenuItem className="py-2" onSelect={() => void makeLink(user)}>
                            {t(user.invited ? "inviteLink" : "resetLink")}
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem className="py-2" onSelect={() => void setActive(user, !user.active)}>
                          {t(user.active ? "deactivate" : "activate")}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="py-2 text-destructive focus:bg-destructive/10 focus:text-destructive"
                          onSelect={() => setDialog({ kind: "delete", user })}
                        >
                          {t("delete")}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      </section>

      {dialog?.kind === "add" || dialog?.kind === "edit" ? (
        <UserDialog
          user={dialog.kind === "edit" ? dialog.user : null}
          isSelf={dialog.kind === "edit" && dialog.user.id === data.viewerId}
          onClose={close}
          onSaved={saved}
          onAdded={(name, link) => setDialog({ kind: "link", name, link })}
          onFailure={report}
        />
      ) : null}
      {dialog?.kind === "link" ? (
        <PasswordLinkDialog name={dialog.name} link={dialog.link} onClose={close} />
      ) : null}

      <AlertDialog open={dialog?.kind === "delete"} onOpenChange={(open) => !open && close()}>
        {dialog?.kind === "delete" ? (
          <AlertDialogContent className="rounded-xl sm:max-w-lg">
            <AlertDialogHeader>
              <AlertDialogTitle>{t("deleteTitle", { name: dialog.user.name })}</AlertDialogTitle>
              <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:space-x-0">
              <AlertDialogCancel className="mt-0 h-11 md:h-9">{tSettings("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                className={cn(buttonVariants({ variant: "destructive" }), "h-11 md:h-9")}
                onClick={() => void remove(dialog.user)}
              >
                {t("delete")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </>
  );
}
