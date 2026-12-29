# Quote System v1.1: ready to be sold

**Date**: 2026-12-28 · **Branch**: `claude/quirky-meitner-mzkxdv` · Builds on [v1.0](2026-10-09-pwa-distribution-design.md); where the two differ, this one holds.

## 0. Goal

Version 1.0 was a good tool for one person. A business that pays for a quotation system also expects this, and stopped here:

| Missing in 1.0 | Now |
|---|---|
| Email only through Resend, which needs a domain and DNS records | The company's own mailbox over SMTP, set up and tested in Settings (§2) |
| One shared password: no idea who did what, a new password for all when somebody leaves | User accounts with two roles (§3) |
| The customer's yes arrives by phone or chat and is typed in | A link where the customer reads, signs or declines (§4) |
| An accepted quote could be edited afterwards | Accepted quotes are locked (§5) |
| One currency for the whole install; changing it changed old quotes | A currency per quote (§6) |
| Prices live in a spreadsheet and are typed again | A price list, imported from that spreadsheet (§7) |

Rules that every part follows:

- **Nothing changes for an existing install until somebody turns it on.** `APP_PASSWORD`, `RESEND_API_KEY` and installs without sign-in work as before. Migrations 0003 to 0009 only add tables and nullable columns, so the previous image still runs on the new database.
- **Set up in the app, not in `.env`.** Precedence stays: Settings > environment > default, per field.
- **No service of ours in between.** Everything runs on the customer's server, also mail and signing.
- **AUTH_SECRET is the one secret.** Each use derives its own key with HKDF or a labelled hash, so no value signed for one purpose is valid for another. Without it: no accounts, no stored credentials, no customer links; the app says so instead of falling back to something weaker.

## 1. New addresses

| Path | Who | Notes |
|---|---|---|
| `/[locale]/products` | signed in | Price list, `?q=&page=` |
| `/[locale]/account` | signed in with an account | Own name, password, sign out other devices |
| `/[locale]/join/[token]` | public | One-time link: choose a password |
| `/[locale]/q/[token]` | public | The customer's page |
| `/api/q/[token]/(view\|answer\|pdf\|stamp)` | public | What that page needs |
| `/api/auth/setup` | public (form POST) | Uses up a one-time link |
| `/[locale]/forgot-password`, `/api/auth/forgot` | public, only with accounts and email set up | Asks for a link to choose a new password |
| `/api/export/products` | signed in | CSV of the price list; `?example=1` for a sample |
| `/api/session` | signed in | 204, or the proxy's 401: what a page asks when an action threw (§9) |

Public paths are listed in `lib/auth/proxy-rules.ts`; everything else needs a session.

## 2. Email (`lib/email/*`, Settings → Email)

- Transport `none | smtp | resend`, per install. Not chosen: `smtp` if `SMTP_HOST` is set, `resend` if `RESEND_API_KEY` is, else `none`.
- Messages are written by the app itself (`lib/email/layout.ts`: HTML tables with inline styles, plus plain text). `resend` and `@react-email/*` are gone; Resend is one `fetch`.
- `sendMail()` returns `{ ok }` or `{ ok: false, reason, detail }`. `reason` is one of eight that the person who set mail up can act on (`auth`, `connection`, `tls`, `sender`, `recipient`, `quota`, `tooLarge`, `rejected`); `detail` is the server's own line. The form shows both, the send window only the reason.
- One connection per message, 10 s to connect, 30 s idle: volumes are a few a day and somebody is waiting at the button.
- **Credentials** (SMTP password, Resend key) live in `app_secrets`, sealed with AES-256-GCM under a key from `AUTH_SECRET`, the name as additional data. The browser learns only whether one is stored. A mail password is sealed together with the server it was entered for and used for that server only (`SMTP_PASSWORD` likewise belongs to `SMTP_HOST`); otherwise anyone who may change the settings could read it by pointing the app at a server of their own.

## 3. User accounts (`lib/auth/accounts.ts`, `services/users.ts`, Settings → Users)

**Mode** is a fact, not a setting: any row in `users` → `accounts`; else `APP_PASSWORD` → `password`; else `off`. The answer is kept for 5 s in the process and dropped at once on a change made in the app. If the database cannot be asked and never answered, the answer is `accounts` (turn people away rather than let everybody in).

- **Switching** creates the first administrator from Settings, in one transaction that locks the table, and signs that browser in. There is no way back in the app.
- **Roles**: `admin`, `member`. Members do everything with quotes and customers and read the price list; settings, users and changes to the price list are for administrators. Checked in every action (`requireAuth` / `requireAdmin`), not only hidden in the UI. Nobody can demote, deactivate or delete themselves, so one administrator is always left.
- **Sessions**: `v2.<exp>.<user id>.<session version>.<HMAC>`. Raising `session_version` signs a user out everywhere: password change, reset, deactivation, "Sign out other devices".
- **Passwords**: scrypt N=2^15, r=8, p=3, cost stored with the hash; NFKC first; at least 10 characters. An unknown address costs the same time as a wrong password.
- **One-time links** instead of passwords set by an administrator: 32 random bytes, only their SHA-256 is stored; 7 days for an invitation, 24 hours for a reset, 1 hour from the command line (`password-link.mjs` in the image, the way back in when no administrator can sign in).
- **Forgot password?** on the sign-in page (`services/password-reset.ts`, only while email is set up) sends a link of its own kind: account, end time (1 hour) and a signature under `AUTH_SECRET` over these, the email address and the session version. Nothing is stored, so asking cannot cancel an administrator's link; whatever raises the session version or changes the address ends it, using it included. The page answers before it looks the address up and always says the same. The link leads to an address this user has signed in at (`users.app_origin`; until then the one the administrator invited them from) or the public address in Settings, never to one the request merely claims.
- **Limits on guessing**: per known device, per address, per account and overall; a browser that signed in before can never be locked out by others (device cookie, bound to its user).
- `quote_events` has `user_id` and `actor_name`. The log shows the account's current name, so nobody can act under a colleague's name and then change back; deleting a user writes the last name into `actor_name`. Names are unique, also against look-alikes (case, width, spaces, invisible characters).
- Changing a user's email address cancels the link that was sent to the old one.

## 4. Customer links (`services/quote-links.ts`, `app/[locale]/q/[token]`)

- Token = 12 random bytes stored in `quote_links` + 15 bytes HMAC under `AUTH_SECRET`. A database copy alone opens nobody's quote. One link per quote; turning it off deletes it, and a new one has a new address.
- Offered only while sign-in is on: otherwise a customer could simply open `/`.
- The page is the same document as the PDF and shows the **current** version. An answer carries the content version it saw (`quoteContentVersion`, a hash of the form values) and is refused if the quote was edited in between; the page then reloads with the new version. Row lock on the quote, so an edit and an answer never cross.
- Refusals: `gone`, `draft` (being revised), `answered`, `expired`, `changed`; each has its own text.
- **Answer**: decision, name (required to accept), reason, signature as strokes (at most 200 strokes and 6,000 points, drawn as SVG in page and PDF, never an uploaded image), time, IP address (only a valid one, and only worth something behind a proxy: whoever reaches the port directly can make it up), user agent, and whether it was given on a signed-in device ("signed in person"). Both dialogs tell the customer what is recorded before they answer.
- Creating, copying, sharing or emailing the link of a draft or a declined quote **offers** it (`offerQuote`: status `sent`). The link dialog says so first, the email dialog where a customer's "no" is undone; both warn when the quote has expired.
- An answer **stands** until the status is changed by hand or the quote is offered again; then `withdrawn_at` is set, nothing is deleted.
- Whoever made the link gets an email with the signed PDF; with a shared password it goes to the reply-to or company address.
- "Opened by the customer" is reported by a script on the page, once per tab, not taken from the request: mail scanners and link previews in chat apps fetch addresses too. Signed-in staff do not count.
- Origin: Settings → Quotes → Public address, else `APP_URL`, else the address in use. The app warns when it is a private one.

It records who accepted what, when and from where. It is not a certified signature, and the documentation says so.

## 5. Locked quotes

`accepted` ⇒ update and delete answer `LOCKED`. Edit offers "Duplicate as new quote" and "Put back to draft". Leaving `accepted` while the customer's signature stands answers `SIGNED` with the signer's name; the UI asks and repeats the call with `voidSignature: true`. If a quote is accepted or deleted while somebody edits it, their save fails with an offer to save it as a new quote.

## 6. Currency per quote (`services/quote-currency.ts`, `lib/currencies.ts`)

- `quotations.currency` (ISO 4217). Null means "saved before 1.1": it is the configured one, and is written down on every start and before Settings changes the currency.
- Nothing is converted. Sums are lists of `{ currency, amount }`, the configured one first, shown as "$1,234,567 + US$12,300.00". The trend chart shows the configured currency.
- A customer's next quote starts in the currency of their last one. An item is suggested with its price only in a currency it was quoted in.
- Unit prices keep up to two decimals also where the currency is shown without them; totals are rounded to the shown unit.
- The PDF shows the same signs as the screen. Its first font lacks a few (₹ ₱ ฿ ₪), as it lacks the letters of many customers' names; `scripts/pdf-fonts.py` builds the two fonts that draw them.

## 7. Price list (`services/price-list.ts`, `lib/spreadsheet.ts`, `lib/product-import.ts`)

- A product is known by **name + description + currency** (unique index, case and outer spaces ignored). The same screw in two sizes is two products. `unit_price` null = no fixed price. No product code: small price lists seldom have one, and nothing else in the app needs it.
- In the quote form the item field shows the price list first, then items quoted before that are not on it. Picking fills in description, unit, price and tax; picking another replaces only what belonged to the item before. A line's menu saves it to the list.
- **Import** in three steps: bring the table (paste, `.xlsx`, `.csv`, `.tsv`), check the columns, see what will happen, then write.
  - The file is read in the browser: a small ZIP and XML reader (no dependency; `DecompressionStream`), at most 10 MB (64 MB unpacked), 256 columns and 2,000 rows. A file made to take long is given up instead of freezing the tab. Text is UTF-8 or UTF-16, else Big5 for Chinese users and windows-1252 for others.
  - A `"` on its own is a mark for "the same as above" and not the start of a cell with quotes; `1/2"` is a size.
  - The header row is found within the first rows (titles over two rows and tables side by side included), and columns by the titles price lists use in both languages, traditional or simplified. Old prices, costs (purchase, supplier, 進價), totals and dates are never chosen as the price by themselves, and FOB or EXW only where there is no other. Without a title for the name, the model is one; a size or a code before it goes into the description where several lines have the same name ("A4 | 影印紙").
  - **Several prices**: the same one with and without tax or in two currencies is one, and the one without tax in the app's currency is taken. Retail and dealer price, two years, two sizes, material and labour, several columns of numbers without titles, or any other column whose numbers go along with the price ("定價 | 實售", "Price | Contractor", "Price | 100 pcs"): only the user can know, so the price stays open and nothing is compared or imported until it is chosen. Titles over what is measured or counted (stock, sizes, days, seats) do not raise the question beside a price; where no title says price, they do ("60分鐘 | 90分鐘").
  - **What Excel shows is what gets imported**: numbers rounded to their cell's format, with the currency sign of that format; the part of a format that is for the number is used, so a zero shown as "-" is a missing price and one shown as 面議 is no fixed price, not $0; hidden rows and columns and what is struck through (a cell or a part of its text) are skipped; a merged cell counts for every row it covers.
  - The app adds tax, so a list whose titles or notes say its prices include it switches on "Take out the tax these prices include", at the default rate or the one the list names. A tax column or a remark can say it for each line (內含 / 外加, or a tick below 是否含稅). "單價(千元)" or "in thousands" switches on "Multiply the prices by 1,000", except for cells that Excel only shows that way. A price column that names a currency sets the currency.
  - **A number changes a price only where it belongs to it**: a percentage is the tax rate beside the word for the tax, not in "含稅，訂金 30%"; 千元 is the unit after 單位 or in the title of the price, not in "滿 3 千元免運". "含安裝、營業稅 5% 另計" is a price without tax, and a sentence about tax that is not understood leaves the prices as they are. Whatever is done to the prices is on screen as a switch or a field, and can be changed.
  - The server compares with the list in one transaction and answers new / changed / unchanged; the same code runs for the preview and for the import.
  - **Never guess a price**: what cannot be read (two prices in a cell, 1.200, a range, a thousand separator that split a CSV), is missing or appears twice is listed first with its row and left out, and so are the totals, tax, discount and deposit of a quote. "12,500" without quotes is two cells of a CSV: it is left out as well, unless the next column is for numbers and "12" is a price like the others, or other cells with a comma are in quotes. "On request", 面議 and the like mean "no fixed price".
  - Nothing is ever removed by an import, and a column the table does not have leaves the stored value alone.
- Export writes the same columns, so export → edit in Excel → import is lossless.

## 8. Data

| Migration | Adds |
|---|---|
| `0003_app_secrets` | `app_secrets(name, value, updated_at)` |
| `0004_users` | `users`; `quote_events.user_id`, `.actor_name` |
| `0005_quote_links` | `quote_links`, `quote_answers` |
| `0006_quote_currency` | `quotations.currency` |
| `0007_products` | `products` with `products_identity_unique` |
| `0008_app_origin` | `users.app_origin` |
| `0009_quote_create_key` | `quotations.create_key` (unique) |

Deleting a quote deletes its link and answers. Deleting a user keeps quotes, events and links; only the reference goes.

## 9. Pages that are out of step (`components/app-shell/session.ts`)

- **An action that throws** got no answer, or one that is not its own. Next.js tells when the server does not know the action any more: the app was upgraded, reload. For the rest `/api/session` is asked: 401 ⇒ the session has expired, sign in; 204 ⇒ the server, or something in front of it, answered with an error; else it is out of reach. Only the first two load the page again, after drafts were written to the device; otherwise it stays as it is. An action that cannot tell who is calling because the database is away answers `INTERNAL`.
- **Saving again after an answer got lost** changes nothing twice. A new quote carries a random key (`create_key`), which stays with the form and with its draft on the device until the quote is saved. The same key with the same content answers with the quote that is there. With other content that quote is left alone (`SAVED_BEFORE`) and the editor asks: update it, or save a new one. An edit based on an older version is a `CONFLICT`, and an edit of an accepted quote is `LOCKED`, only if the quote does not already say just that. A copy of a quote that was saved as it is keeps its key when the page is loaded again (the browser's history entry names its draft); the same quote copied once more, for another customer, is another quote.
- **Every open form has a draft of its own** on the device (`lib/form-drafts.ts`), so neither another new quote nor the same quote in a second tab replaces it. The editor offers the drafts that say more than the form starts with, newest first and by customer. Restoring one goes on with it, and what was typed before stays as another draft. A draft goes when its quote is saved, when it is discarded, when somebody signs out, and 30 days after the last change unless it is on offer.
- **What was typed into an older version of a quote** is offered by the editor of the newest one, which says that the quote was updated in between. A draft carries the version it was typed into, so restoring it changes only the fields that were typed into (`ontoLatest` in `components/quote-form/conflict.ts`): a price a colleague has changed meanwhile stays. Where both changed the same, what was typed stands and the banner names the sections to check. A contact stays with its company, and amounts with their currency.
- **A status change names the status on screen** (`from`), and so do sending a quote by email and giving out its link, which can put it back to `sent`. If it is no longer that one, the answer is `CONFLICT`, nothing is sent or changed, and the page shows the current one. An answer the customer gives while an email is on its way stands.
- **A number is read the same everywhere** (`lib/decimal-input.ts`): "1,250.50", "12,5" and full-width digits mean the same to the form, its preview, the check before saving and a draft.
- **Typed before the scripts were there** (`hooks/use-typed-early.ts`): React keeps it on screen without telling the form, and puts the text it was sent back into a text area. So as the form starts, it takes over what the fields have, and the text areas get back what they had, with the cursor. The forms say `autocomplete="off"`, because a browser that goes back to a page fills it in again after that, text areas also with what nobody typed; saving would then undo what somebody else has saved since.

## 10. Limits

In memory, per process (one container per install). `TRUST_PROXY_HOPS` decides which `X-Forwarded-For` entry counts.

| What | Limit |
|---|---|
| Sign-in, unknown browser | 5 failures per address and 10 per account in 15 min, 30 a minute for all |
| Sign-in, known device | 5 failures in 15 min |
| Choosing a password by link | 20 per address in 15 min |
| Asking for a new password | 3 per email address in an hour, 10 per address in 15 min, 30 a minute for all |
| Customer's answer | 30 per address and 30 per link in an hour |
| Customer's PDF | 30 per address in 10 min |
| Customer's page views counted | 60 per address in an hour |
| Emailing quotes | 20 per address and 50 in total in an hour |
| Test emails | 15 in 15 min |

## 11. Not in this version

Customer records that can be edited on their own (they are still a snapshot per quote), quote → invoice, bank or tax-office interfaces, product codes and stock, several companies in one install, offline editing.

## 12. For the owner to decide

- **Licence.** The code is MIT: whoever gets it may use, change and resell it. Selling installation, hosting or support works with that; selling licences does not, unless the licence of future versions changes. Third-party notices stay as they are either way.
- **Releases.** Images and the installer are published only by a `v*` tag. Until the first one exists, the install command in the README has nothing to download.
