import { present } from "@/components/quote-document/format";
import type { AppLocale } from "@/i18n/locales";
import { pickCompanyName } from "@/lib/company-name";
import type { EmailCompany } from "@/lib/email/layout";
import type { EffectiveSettings } from "@/lib/settings/types";

/** The sender's details as every email signs off with them, named in the email's language. */
export function emailCompany(company: EffectiveSettings["company"], lang: AppLocale): EmailCompany {
  const name = pickCompanyName(company.name, company.nameLocal, lang);
  return {
    name,
    altName: [company.name, company.nameLocal].map((n) => n.trim()).find((n) => n && n !== name) ?? null,
    address: present(company.address),
    phone: present(company.phone),
    email: present(company.email),
    website: present(company.website),
  };
}
