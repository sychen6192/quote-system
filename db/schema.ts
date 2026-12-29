import {
  pgTable,
  serial,
  text,
  integer,
  bigint,
  numeric,
  boolean,
  timestamp,
  date,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import type { Signature } from "@/lib/signature";

/*
 * Money is stored as integer minor units ×100 ("cents") in bigint columns
 * (mode "number": safe up to 2^53, i.e. ~90 trillion major units).
 * Tax and percentage discounts are stored as basis points (500 = 5.00%).
 * Quantities are numeric(12,3) so hours / kg / m² can be fractional.
 *
 * Every schema change needs a committed migration: `npm run db:generate`.
 * drizzle/0000_baseline.sql is hand-edited to be idempotent; never edit a
 * migration that has already shipped.
 */

// 1. Customers — one row per quote (a bill-to snapshot that keeps historical
//    quotes unchanged when a later quote edits the same company). The
//    customer directory groups rows by normalised company name.
export const customers = pgTable(
  "customers",
  {
    id: serial("id").primaryKey(),
    companyName: text("company_name").notNull(),
    contactPerson: text("contact_person"),
    phone: text("phone"),
    address: text("address"),
    vatNumber: text("vat_number"),
    email: text("email"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => [
    index("customers_company_name_norm_idx").on(
      sql`lower(btrim(${t.companyName}))`
    ),
    index("customers_vat_number_idx").on(t.vatNumber),
  ]
);

export const USER_ROLES = ["admin", "member"] as const;

// 1b. User accounts. While the table is empty everyone shares APP_PASSWORD
//     (or sign-in is off); from the first row on, people sign in as themselves.
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  /** lower case (lib/auth/accounts.ts) */
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role", { enum: USER_ROLES }).notNull().default("member"),
  /** null until the person has opened their link and chosen a password */
  passwordHash: text("password_hash"),
  active: boolean("active").notNull().default(true),
  /** part of every session token: raising it signs the user out everywhere */
  sessionVersion: integer("session_version").notNull().default(1),
  /** SHA-256 of the one-time link for choosing a password */
  linkTokenHash: text("link_token_hash").unique(),
  linkExpiresAt: timestamp("link_expires_at"),
  /** The address this person opens the app at, for the links sent to them (services/password-reset.ts). */
  appOrigin: text("app_origin"),
  lastSignInAt: timestamp("last_sign_in_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "rejected"] as const;
export const DISCOUNT_TYPES = ["amount", "percent"] as const;

// 2. Quotations
export const quotations = pgTable(
  "quotations",
  {
    id: serial("id").primaryKey(),
    quotationNumber: text("quotation_number").notNull().unique(),
    /** Random, from the form that saved it: saving again after a lost answer finds this quote, not a second one. */
    createKey: text("create_key").unique(),
    customerId: integer("customer_id").references(() => customers.id),
    title: text("title"),
    salesperson: text("salesperson").notNull(),
    issuedDate: date("issued_date").defaultNow(),
    validUntil: date("valid_until").notNull(),
    // UI labels: paymentMethod = 付款條件 (payment terms),
    // shippingMethod = 交貨方式, shippingDate = 交貨日期.
    shippingDate: date("shipping_date"),
    paymentMethod: text("payment_method"),
    shippingMethod: text("shipping_method"),
    // ISO 4217. Null: saved by a version that had one currency for all quotes,
    // so the configured one (services/quote-currency.ts writes it down).
    currency: text("currency"),
    // Financials in cents (see header comment)
    subtotal: bigint("subtotal", { mode: "number" }).notNull().default(0),
    discountType: text("discount_type", { enum: DISCOUNT_TYPES })
      .notNull()
      .default("amount"),
    // cents when discountType = 'amount', basis points when 'percent'
    discountValue: bigint("discount_value", { mode: "number" })
      .notNull()
      .default(0),
    discountAmount: bigint("discount_amount", { mode: "number" })
      .notNull()
      .default(0),
    taxRate: integer("tax_rate").default(500), // basis points: 500 = 5.00%
    taxAmount: bigint("tax_amount", { mode: "number" }).notNull().default(0),
    // Untaxed pass-through fees (shipping etc.), added after tax.
    otherFees: bigint("other_fees", { mode: "number" }).default(0),
    totalAmount: bigint("total_amount", { mode: "number" }).notNull().default(0),
    status: text("status", { enum: QUOTE_STATUSES }).default("draft"),
    notes: text("notes"),
    terms: text("terms"),
    sentAt: timestamp("sent_at"),
    decidedAt: timestamp("decided_at"),
    // NOT NULL (0002) so the list's newest/oldest order is a plain index scan.
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => [
    index("quotations_created_at_idx").on(t.createdAt),
    index("quotations_customer_id_idx").on(t.customerId),
    index("quotations_status_idx").on(t.status),
    index("quotations_valid_until_idx").on(t.validUntil),
  ]
);

// 3. Quotation items
export const quotationItems = pgTable(
  "quotation_items",
  {
    id: serial("id").primaryKey(),
    quotationId: integer("quotation_id").references(() => quotations.id, {
      onDelete: "cascade",
    }),
    position: integer("position").notNull().default(0),
    productName: text("product_name").notNull(),
    description: text("description"),
    unit: text("unit"),
    quantity: numeric("quantity", { precision: 12, scale: 3, mode: "number" })
      .notNull()
      .default(1),
    unitPrice: bigint("unit_price", { mode: "number" }).notNull(), // cents
    isTaxable: boolean("is_taxable").default(true),
  },
  (t) => [
    index("quotation_items_quotation_id_idx").on(t.quotationId, t.position),
    index("quotation_items_product_name_norm_idx").on(
      sql`lower(btrim(${t.productName}))`
    ),
  ]
);

// 4. Quote activity log (types: services/events.ts)
export const quoteEvents = pgTable(
  "quote_events",
  {
    id: serial("id").primaryKey(),
    quoteId: integer("quote_id")
      .notNull()
      .references(() => quotations.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    /** Who did it. The name is shown once the account is gone; until then the account's own is. */
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    actorName: text("actor_name"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("quote_events_quote_id_idx").on(t.quoteId, t.createdAt)]
);

// 4b. The page where a quote's customer reads and answers it: one address per
//     quote, gone when the row is.
export const quoteLinks = pgTable("quote_links", {
  quoteId: integer("quote_id")
    .primaryKey()
    .references(() => quotations.id, { onDelete: "cascade" }),
  /** the random half of the address; the rest is signed (lib/server/share-token.ts) */
  key: text("key").notNull().unique(),
  /** hears about the answer */
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  /** where they use the app, for the button in that email; never taken from a customer's request */
  origin: text("origin"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  /** opened by the customer, not by people who are signed in */
  viewCount: integer("view_count").notNull().default(0),
  lastViewedAt: timestamp("last_viewed_at"),
});

export const QUOTE_DECISIONS = ["accepted", "declined"] as const;

// 4c. What customers answered on that page. The newest row without
//     withdrawn_at is the answer that stands; changing the quote's status
//     afterwards withdraws it.
export const quoteAnswers = pgTable(
  "quote_answers",
  {
    id: serial("id").primaryKey(),
    quoteId: integer("quote_id")
      .notNull()
      .references(() => quotations.id, { onDelete: "cascade" }),
    decision: text("decision", { enum: QUOTE_DECISIONS }).notNull(),
    /** who accepted; optional when declining */
    name: text("name"),
    comment: text("comment"),
    signature: jsonb("signature").$type<Signature>(),
    /** given on a device that was signed in: the salesperson's own, at the customer's */
    inPerson: boolean("in_person").notNull().default(false),
    ip: text("ip"),
    userAgent: text("user_agent"),
    withdrawnAt: timestamp("withdrawn_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("quote_answers_quote_id_idx").on(t.quoteId, t.id)]
);

// 5. The price list: what the quote form suggests first. A quote copies what
//    it takes from here, so a new price never changes an old quote.
export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    unit: text("unit"),
    unitPrice: bigint("unit_price", { mode: "number" }), // cents; null: no fixed price
    currency: text("currency").notNull(),
    isTaxable: boolean("is_taxable").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    // One price per product, specification and currency. The description is
    // hashed: an index entry cannot hold 2,000 characters.
    uniqueIndex("products_identity_unique").on(
      sql`lower(btrim(${t.name}))`,
      sql`md5(lower(btrim(coalesce(${t.description}, ''))))`,
      t.currency
    ),
  ]
);

// 6. Race-safe quote number counters, one row per rendered number prefix
//    (e.g. scope "QT-20261009-" for the default daily pattern).
export const quoteCounters = pgTable("quote_counters", {
  scope: text("scope").primaryKey(),
  value: integer("value").notNull().default(0),
});

// 7. App settings edited in the Settings page (single row, id = 1).
//    Values here override env vars, which override built-in defaults.
export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey().default(1),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 7b. Credentials saved in the Settings page (SMTP password, Resend key),
//     encrypted with a key derived from AUTH_SECRET (lib/server/secret-box.ts).
//     Apart from app_settings, whose values are sent to the Settings page.
export const appSecrets = pgTable("app_secrets", {
  name: text("name").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 8. Uploaded branding images (logo / stamp / icon), base64-encoded so a
//    plain pg_dump backs up everything.
export const brandingAssets = pgTable("branding_assets", {
  kind: text("kind", { enum: ["logo", "stamp", "icon"] }).primaryKey(),
  mime: text("mime").notNull(),
  dataBase64: text("data_base64").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Relations
export const customersRelations = relations(customers, ({ many }) => ({
  quotations: many(quotations),
}));

export const quotationsRelations = relations(quotations, ({ one, many }) => ({
  customer: one(customers, {
    fields: [quotations.customerId],
    references: [customers.id],
  }),
  items: many(quotationItems),
  events: many(quoteEvents),
  link: one(quoteLinks, {
    fields: [quotations.id],
    references: [quoteLinks.quoteId],
  }),
  answers: many(quoteAnswers),
}));

export const quotationItemsRelations = relations(quotationItems, ({ one }) => ({
  quotation: one(quotations, {
    fields: [quotationItems.quotationId],
    references: [quotations.id],
  }),
}));

export const quoteEventsRelations = relations(quoteEvents, ({ one }) => ({
  quote: one(quotations, {
    fields: [quoteEvents.quoteId],
    references: [quotations.id],
  }),
  user: one(users, {
    fields: [quoteEvents.userId],
    references: [users.id],
  }),
}));

export const quoteAnswersRelations = relations(quoteAnswers, ({ one }) => ({
  quote: one(quotations, {
    fields: [quoteAnswers.quoteId],
    references: [quotations.id],
  }),
}));

export const quoteLinksRelations = relations(quoteLinks, ({ one }) => ({
  quote: one(quotations, {
    fields: [quoteLinks.quoteId],
    references: [quotations.id],
  }),
}));
