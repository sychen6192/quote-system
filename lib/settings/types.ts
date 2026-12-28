// Contract for runtime settings (spec §6). Implemented by services/settings.ts.
// Client components must only ever see PublicAppConfig.

import type { MailTransport, SmtpSecurity } from "./schema";

export type BrandingKind = "logo" | "stamp" | "icon";

export type EffectiveSettings = {
  company: {
    name: string;
    nameLocal: string;
    address: string;
    vatNumber: string;
    email: string;
    phone: string;
    website: string;
    /** true when no company name was configured anywhere (placeholder branding) */
    isDefault: boolean;
  };
  /** null when every payment field is empty (section hidden) */
  payment: {
    bankName: string;
    bankCode: string;
    accountName: string;
    accountNumber: string;
  } | null;
  quote: {
    numberPattern: string;
    validityDays: number;
    defaultTaxRate: number;
    defaultNotes: string;
    defaultTerms: string;
    defaultSalesperson: string;
    /** null: not chosen, so only quotes in TWD show it */
    showAmountInWords: boolean | null;
    footerText: string;
    /** origin of the customers' links, e.g. https://quote.example.com; "" = whatever staff use */
    publicUrl: string;
  };
  money: {
    currency: string;
    currencyLocale: string;
    fractionDigits: number;
  };
  appearance: { brandColor: string };
  region: { timezone: string };
  mail: {
    /** a way to send is chosen and everything it needs is there */
    enabled: boolean;
    transport: MailTransport;
    /** Resend API key. NEVER send to the client. */
    apiKey: string;
    /** The password: NEVER send to the client. */
    smtp: { host: string; port: number; security: SmtpSecurity; user: string; password: string };
    senderName: string;
    senderEmail: string;
    ccEmails: string[];
    replyTo: string;
  };
  features: { twVatLookup: boolean };
  /** Changes whenever settings or branding assets change (cache busting). */
  version: string;
};

export type PublicAppConfig = {
  /** Installed-app name: APP_NAME env || local/main company name || "Quote System" */
  appName: string;
  companyName: string;
  companyNameLocal: string;
  isDefaultCompany: boolean;
  currency: string;
  currencyLocale: string;
  fractionDigits: number;
  defaultTaxRate: number;
  validityDays: number;
  defaultSalesperson: string;
  showAmountInWords: boolean | null;
  timezone: string;
  brandColor: string;
  twVatLookup: boolean;
  mailEnabled: boolean;
  /** people sign in, with a shared password or with their own account */
  authEnabled: boolean;
  /** e.g. /api/branding/logo?v=<version> */
  logoUrl: string;
  iconUrl: string;
  version: string;
};

/** Branding data a quote document (HTML or PDF) needs. */
export type DocumentBranding = {
  company: EffectiveSettings["company"];
  payment: EffectiveSettings["payment"];
  /** html mode: URL; pdf mode: data URI. Always set (falls back to default logo). */
  logoSrc: string;
  /** null when no stamp is configured */
  stampSrc: string | null;
  brandColor: string;
  /** the configured currency; a quote may be in another (lib/money quoteMoney) */
  currency: string;
  currencyLocale: string;
  fractionDigits: number;
  showAmountInWords: boolean | null;
  footerText: string;
  timezone: string;
};

export type BrandingAsset = { data: Buffer; mime: string; version: string };

export type { SettingsSection } from "./schema";
