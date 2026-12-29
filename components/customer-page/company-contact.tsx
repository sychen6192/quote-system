import { useTranslations } from "next-intl";
import type { DocumentBranding } from "@/lib/settings/types";
import { cn } from "@/lib/utils";

const linkClass =
  "inline-flex min-h-11 items-center break-all rounded-sm text-primary underline-offset-4 hover:underline md:min-h-8";

/** How to reach the business; nothing when it has given neither an email nor a phone number. */
export function CompanyContact({
  company,
  className,
}: {
  company: DocumentBranding["company"];
  className?: string;
}) {
  const t = useTranslations("CustomerPage");
  const email = company.email.trim();
  const phone = company.phone.trim();
  if (!email && !phone) return null;
  return (
    <section aria-label={t("contact")} className={cn("text-sm", className)}>
      <p className="font-medium text-foreground">{t("contact")}</p>
      <ul className="mt-1">
        {phone ? (
          <li>
            <a href={`tel:${phone.replace(/[^\d+#*,;]/g, "")}`} className={linkClass}>
              {phone}
            </a>
          </li>
        ) : null}
        {email ? (
          <li>
            <a href={`mailto:${email}`} className={linkClass}>
              {email}
            </a>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
