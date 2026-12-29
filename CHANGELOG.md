# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.1.1] - 2026-12-29

Fixes for the PDF, and dependency updates. Upgrading needs no change to `.env` and no manual step: there are no database migrations in this release.

### Fixed

- **The PDF prints names in other languages.** Names in simplified Chinese, Japanese or Korean, and letters such as the Polish "Ł" or the Turkish "ş", came out as other letters or not at all, although the quote was right on screen. So did ☑, ☐, ⌀ and emoji. The PDF now has the letters for simplified Chinese, Japanese and Korean, for every language written in Latin, Greek or Cyrillic letters, and for common signs. Other scripts, such as Thai or Arabic, still cannot be printed: they show as "�" instead of as wrong letters.
- **Long texts stay in their place in the PDF.** A long subject, company name or account name ran past the edge of its box instead of going on in the next line.
- **No more stray hyphens in the PDF.** A line that ended next to a bracket or between Chinese and Latin letters could get a "-" that nobody had typed, which looked like part of a model number.
- Words copied from two cells of a spreadsheet are no longer glued together in the PDF.
- Curly quotes in English texts no longer leave a gap in the PDF ("the customer’ s").
- Amounts in Indian rupees, Philippine pesos, baht and shekels carry their sign in the PDF, as they do on screen, instead of the currency's code.

### Changed

- **Dependencies updated** (the open Dependabot updates), among them React 19.3.1, Radix UI, @react-pdf/renderer 4.9.2, next-intl 4.17 and Playwright 1.66.
- The Docker image is about 7 MB larger: the fonts for the languages above.

## [1.1.0] - 2026-12-28

Email from your own mailbox, user accounts, customers who sign online, a currency per quote and a price list. Upgrading from 1.0 needs no manual step and no change to `.env`: seven migrations run on start, existing quotes keep their numbers and amounts, and email, accounts and customer links stay as they were until you set them up. One thing changes at once: an accepted quote has to be put back to "Draft" before it can be edited or deleted. User accounts, customer links and a mail password saved in Settings need `AUTH_SECRET`, which the installer has always written. Take a backup first; 1.0.2 also runs on the upgraded database if you have to go back.

### Added

- **Customers answer online.** Each quote can have a link (Customer link on the quote, or the "Review and sign online" button in the email) to a page where the customer reads it, downloads the PDF, and accepts with their name and a drawn signature or declines with a reason, without an account. The quote becomes accepted or rejected, the signature and time are printed in the signature box of the page and the PDF, and whoever made the link gets an email with the signed copy. You see when the customer last opened it, also in the quotes list. An answer always belongs to the version the customer saw: an edit in between asks them to look again, and changing the status by hand sets the answer aside. The customer is told that the time, IP address and browser are recorded with the answer. Links are random and signed with `AUTH_SECRET`, can be turned off at any time, and are only offered while sign-in is on. Set the address customers can reach under Settings → Quotes (or `APP_URL`) if you use the app under a private one. See [Customer links](docs/deploy/customer-links.md).
- **A currency per quote.** The button above a quote's items shows its currency and offers the common ones. Amounts follow the currency's decimals and are never converted. A customer's next quote starts in the currency of their last one, and an item is suggested with its price only if it was quoted in that currency before. The dashboard, the quotes list, the customers and the CSV keep currencies apart ("$1,234,567 + US$12,300.00"). The currency in Settings is the one new quotes start with, so changing it no longer changes what existing quotes say; upgrading writes the currency in use so far on every quote.
- **A price list.** Keep what you sell in one place, with descriptions, units and prices, and pick it on a quote: the item field lists the price list first, then the items quoted before. Bring in the list you already have by pasting cells or opening an Excel or CSV file (Big5 included): the columns are recognised and can be changed, and a preview shows what is new, what changes and which rows are left out, and why, before anything is saved. If the list has several prices, such as retail and dealer, you choose the one for your quotes; what you paid yourself is never taken for it. Prices that include tax are converted to prices before tax, at the rate the list names or your own; prices in thousands are multiplied; both are shown and can be changed. A currency in a title or a cell format is taken over. Importing the list again updates prices and never removes anything. "On request" in the price column is kept as a product without a fixed price. A line on a quote can be saved to the price list from its ⋯ menu, and the list can be exported as CSV and imported again. With user accounts, members use the list and administrators change it. On phones it sits with Settings under "More".
- **User accounts.** Settings → Users switches from the shared password to an account per person: everyone signs in with their own email address and password, administrators manage settings and users, members work with quotes and customers, and the activity log of a quote names who did what. New users get a one-time link (sent by email when that is set up) to choose their password, so nobody ever handles somebody else's. Whoever forgot theirs has a link sent to them from the sign-in page, or gets one from an administrator. Deactivating someone signs them out everywhere at once. Nothing changes until you switch: installs with `APP_PASSWORD` keep working as before. If no administrator can sign in, `docker compose exec app node password-link.mjs you@example.com` is the way back in. See [User accounts](docs/deploy/users.md).
- **Send email from your own mailbox.** Settings → Email now offers three ways: off, your own mail server or mailbox (SMTP; one button fills in Gmail's), or Resend. "Send test email" sends one message and, if it fails, says why in plain words along with the server's own reply. The password or API key is stored encrypted with `AUTH_SECRET`, is never sent to a browser, and still can come from `.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD`, `RESEND_API_KEY`). A password is only ever used with the mail server it was entered for: another server asks for one of its own. Installs with only `RESEND_API_KEY` keep working unchanged. See the [email guide](docs/deploy/email.md).
- **A failed send says why.** Sending a quote now tells a refused address from a wrong password, an unreachable server or a sending limit.
- **Pick a customer from a list.** Clicking the empty company name field on a quote (or its ▾ button) lists the customers you quoted most recently. Picking one fills in the contact person, email, phone, VAT number and address from their last quote, plus its payment terms and delivery method (only into those fields while they are empty or still hold what an earlier pick put there, so nothing typed by hand is replaced; a message says what was carried over). Typing still searches every saved customer, as before. "New quote" from the customer list carries the terms too.
- **Pick an item from a list.** The same works for an item's name: a click on the empty field (or ▾) lists the items used most recently with their price and unit, and picking one fills in the description, unit, unit price and tax setting, then moves on to the quantity.
- **The salesperson is remembered.** Without a default salesperson in Settings, a new quote starts with the salesperson of the last quote saved on that device (phone, computer). A default set in Settings still comes first.
- **Mark a quote as sent in one tap.** After a draft's PDF is downloaded or shared, a message offers "Mark as sent", so the dashboard's open pipeline and acceptance rate count it. Emailing from the app already marked it sent.
- **Change the status from the quotes list.** The ⋯ menu of each quote lists the four statuses, with Undo.
- **Accepted per month on the dashboard.** Columns for the last 12 months, this month in the brand colour. Pointing at, tapping or focusing a column (arrow keys move along) shows that month's total and how many quotes it was.
- **"Mark as accepted" on a sent quote.** While a quote is with the customer, that is its main button (one click, with Undo); Download PDF stays beside it. On phones it takes the place of Send, which moves into the ⋯ sheet.
- **A filtered quotes list says what it adds up to**, for example "3 matching quotes, $942,480 in total" for the sent ones or for one customer.
- **Valid-until follows the quote date.** Moving the quote date moves valid-until by the same number of days, so a 30-day quote stays a 30-day quote.

### Changed

- **Accepted quotes are locked.** They can no longer be edited or deleted, so they keep saying what the customer agreed to. Edit offers two ways on: duplicate the quote, or put it back to "Draft" first. If the customer signed online, changing the status asks first, because it voids the signature. When a quote is accepted or deleted while you are still editing it, your changes can be saved as a new quote.
- **Picking another item on a line** replaces the description, unit and price of the item before, also in a copied or saved quote, and keeps what you typed yourself.
- The default brand colour is slightly lighter in the dark theme, so links stay readable on the row under the pointer.
- **Sharing a quote** from a browser that cannot share files opens the customer link instead of copying an address only you can open.
- **Emailing a rejected quote, or giving out its customer link again, puts it back to "Sent"**, since it is on offer again.
- **The dashboard leads with one figure.** What was accepted this month comes first, with last month's total beside it; open pipeline, acceptance rate, drafts and expired quotes share one strip under the chart instead of four equal cards. Expired quotes have their own figure, and each figure still opens the quotes it counts.
- **The customers list is denser.** A row is two lines (the contact's name over phone and email) and "New quote" is a text button, so twice as many customers fit on a screen; phone cards are a third shorter. A row or card opens that customer's quotes.
- **On a phone, the lines of a quote fold.** A line with a name shows as one row (name, quantity × price, amount); a tap opens it, and the ⋯ menu still moves, duplicates or removes a folded line. Adding a line folds the others. Lines with an error stay open.
- **Less text on screen.** Descriptions under headings, field hints that repeat the label or placeholder, and server setup notes (`.env`, API keys, the sign-in password, backups) are gone from Settings, the quote form, the dashboard and the sign-in page; that is what the README is for. Messages that remain are shorter. On phones, Settings no longer repeats the selected tab's name as a heading.
- The phone tab bar is less see-through, so its labels stay readable over whatever scrolls under it.
- **Less decoration.** Icons that only repeated the text next to them are gone: in tinted tiles beside headings, KPI labels, empty states, list options, contact lines and most buttons, plus the customer initials. Also gone: the "Welcome" and "404" labels over headings, the brand-coloured wash behind the sign-in card, the pulsing dot and icon tiles on the offline page, and the arrows after "View all" and on the KPI cards. Icons that are the control itself, mark a state, or sit in an action bar or menu stay. The sign-in page now reads "Sign in to (company)".

### Security

- **Next.js 16.5.3**, which fixes the published advisories for 16.4 (its production build refused to run). The email packages with known vulnerabilities (`@react-email/*`, `resend`) are gone: the messages are now written by the app itself, and `npm audit` reports nothing for the packages the app ships.

### Fixed

- **A lost connection is no longer taken for an expired session.** The app went to the sign-in page, and saving once more could make a second quote. It now says what is wrong and keeps what you typed, also when the server or its database is away for a moment. Saving again finds the quote that was already saved, also after the page was loaded again. If you changed something in between, it asks whether to update that quote or to save a new one. A page that was open during an upgrade loads the new version by itself.
- **What you type while the page is still loading is kept.** On a slow connection it disappeared, or the quote and the settings were saved without it.
- **Unfinished quotes no longer replace each other.** The draft of a new quote was lost as soon as you typed into another one, also in a second tab. The editor now offers each of them by the customer's name, and restoring one keeps what you have typed so far as another draft.
- **Changes you typed but did not save are no longer lost when the quote is sent, accepted or edited in the meantime.** They were deleted without a word; now the editor offers to restore them. Restoring changes only what you typed, so what a colleague has changed meanwhile stays; where you both changed the same, the editor says where to look.
- **A number with a comma can be saved with Ctrl/⌘+S right after typing it.** "1,250.50" was refused until you left the field.
- Drafts are no longer deleted when you press "Sign out" and then stay on the page because of unsaved changes.
- **A page left open no longer overwrites a newer status**, also when you email the quote or give out its link from there. If the customer or a colleague changed it meanwhile, the page shows that first.
- In Firefox, a first visit could be told that a new version was ready.
- Behind a reverse proxy that does not pass on the host name, signing in ended at a page with `{"error":"CROSS_ORIGIN"}`. The sign-in page now says what to change, and the HTTPS guide has a section on [your own reverse proxy](docs/deploy/https.md#your-own-reverse-proxy) with an nginx example.
- Share always sends the current PDF, also if the quote was edited after the menu had been opened once.
- `CURRENCY=NTD` and `CURRENCY=RMB` work like `TWD` and `CNY`. Rupiah, Colombian pesos and other currencies written without decimals look the same whatever the browser makes of them.
- The PDF's font has no sign for Indian rupees, Philippine pesos, baht and shekels, nor the thin space between digits in the French number format: those amounts now carry the currency's code and an ordinary space.
- Messages that report success, a warning or an error are easier to read in the light theme, and so is the "Rejected" badge: their text colours missed the 4.5:1 contrast that the rest of the app keeps.
- The sort order of the quotes list and the currency in Settings are no longer empty until the page has finished loading.
- Table headings no longer wrap: in Chinese a heading next to a wide column broke after every character ("報價單" took three lines in Customers).
- In the quote editor on a 1280px screen with the preview open, the item name field was about ten characters wide. It is wider now, and the number columns are narrower. A unit such as "hour" is no longer cut off next to it.
- On a phone, a line of a quote no longer folds under your fingers when you start typing in it before the page has finished loading.
- Clicking a button in a message (Undo, Reload…) no longer takes focus, which could make a menu opened right afterwards close by itself once the messages went away.

## [1.0.2] - 2026-10-11

Dependency updates and small fixes. Upgrading needs no change to `.env` and no manual step: there are no database migrations in this release.

### Changed

- **Dependencies updated** (the open Dependabot updates): React 19.3, zod 4.6, react-hook-form 7.89, @react-pdf/renderer 4.9, Radix UI, lucide-react 1.x, Playwright 1.63, Jest 30, dotenv 18, and actions/checkout and actions/setup-node v7 in CI. `npm audit` reports nothing for the packages the app ships; the remaining advisories are in build and test tools.

### Fixed

- **Date fields no longer stick out of their card on iPhone.** Safari gave the issue date, valid-until and delivery date fields its own native frame and a minimum width, so on phones they ran past the right edge of the form card, came out taller than the other fields and centred the date. They now size and align like every other input; tapping still opens the iOS date picker.
- **Typing a currency or number format after picking "Other…" goes into its field.** In Settings → Regional, focus went back to the drop-down as it closed (also when "Other…" was picked again), so the first letters typed picked a listed value instead (typing "uah" selected USD) and the field disappeared again. The field also starts with the previous value selected, so typing replaces it; a currency code used to stay stuck at the old three letters.
- **The Docker image now carries the license and notice files of the npm packages it ships**, in `/app/THIRD_PARTY_LICENSES.txt`. `THIRD_PARTY_NOTICES.md` said they were in the image, but the standalone build copies none. `npm run licenses` writes the same file from a checkout after `npm run build`.

## [1.0.1] - 2026-10-10

Fixes from a security, data and usability review of 1.0.0. Upgrading is recommended for every install; read the upgrade notes at the end of this section first.

### Security

- **Quotes and settings leaked through `/_next/…` URLs.** Next.js rendered pages such as `/_next/quotes/1` or `/_next/settings` (with the bank account) into the body of a 404, also for visitors who were not signed in. Everything under `/_next/` except Next.js's own files now gets an empty 404.
- **Open redirect after sign-in.** A crafted `next` parameter (`/.//evil.example`, `/%2e//…`) could send people to another site after signing in. It is checked again after dot segments are resolved, and redirects never leave the app's origin.
- **Sign-in throttling can no longer lock everyone out.** A browser that has signed in before carries a signed device cookie and is limited on its own (5 failures per 15 minutes), so guesses from elsewhere never block it. Other browsers are limited per client address and by a shared cap of 30 failed attempts a minute; successful sign-ins no longer count. The address is the `X-Forwarded-For` entry written by the nearest proxy instead of the first one, which the client controls; the new `TRUST_PROXY_HOPS` setting covers chains of several proxies.
- **Optional host-name check with sign-in off (`APP_HOSTS`).** Without `APP_PASSWORD`, a web page could reach the app through DNS rebinding. Set the new `APP_HOSTS` to the names you use, and every other name gets "Unknown host" (HTTP 421); IP addresses, `localhost`, single-label and private names (`.local`, `.lan`, `.home.arpa`…) and `SITE_ADDRESS` always work. The check is opt-in: without `APP_HOSTS` every name is served, and the app logs a warning the first time it is reached under a name that is not local. Sign-in (the installer sets a password) remains the recommended protection.
- **Email and 統編 lookup limits can no longer be dodged with made-up addresses.** They use the same client address as sign-in, and besides the per-address limits (20 emails an hour, 30 lookups a minute) there are now caps for all clients together (50 emails an hour, 60 lookups a minute); a request refused by one limit no longer uses up the other.
- **The sign-in page no longer carries the default salesperson's name** or which features (email, 統編 lookup) are turned on in its page data.
- `robots.txt` and an `X-Robots-Tag: noindex, nofollow` header on every response keep the app, its PDFs and CSV exports out of search engines.

### Fixed: quotes and data

- **Totals add up as printed.** When amounts are shown without cents (TWD by default), line amounts, discount, tax and other fees are rounded to whole dollars before they are added up, in the editor, on the quote page and in the PDF and email. A quote that still holds figures with cents shows cents throughout instead of hiding them.
- **Times are no longer off when PostgreSQL is not set to UTC.** The app's database connections now use UTC; a database in Asia/Taipei used to shift created and updated times by 8 hours. The bundled PostgreSQL uses UTC and was not affected.
- **CSV export includes every quote.** It stopped at 10,000 rows; it now streams all of them in batches.
- **CSV amounts keep their cents.** For a currency shown without cents (TWD), an amount that still holds cents, such as the tax of a quote saved before 1.0.1, is written with two decimals (`16.65`) instead of being rounded (`17`), so each row adds up to its total.
- **"View quotes" for a customer shows exactly that customer.** It used to search by name, so "Acme" also listed "Acme Holdings". The list shows a removable customer filter, and the CSV export follows it.
- **Edits made elsewhere are no longer overwritten silently.** Saving a quote that changed after you opened it offers "Reload latest" (your changes are kept as a draft you can restore) or "Save anyway".
- Quantities above 999,999,999.999 get a field error instead of failing to save.
- A search containing a NUL or other control character no longer causes a server error, and text fields reject NUL characters.
- The quote list and dashboard sort by creation time using its index; migration `0002` gives quotes without a creation time their issue date and makes the column required.
- PDFs wrap long unbroken Latin text (URLs, long words) instead of running past the margin, and size the price and amount columns for very large figures.

### Fixed: installed app

- **The offline page appears behind a reverse proxy.** When Caddy, Cloudflare or a NAS proxy answers 502, 503, 504 or 520–530 because the server is down, the installed app shows its offline page and reloads once the server is back, instead of showing the proxy's error.
- **Signing out deletes the quote drafts** saved in that browser. Drafts are kept when a session simply expires.
- **A placeholder icon is no longer cached for a year.** If the database was unreachable while an icon was requested, the default icon could stick to installed apps; such responses are now cached for 5 minutes, and a short database outage keeps the last good logo and icon.
- The manifest is linked with `crossorigin="use-credentials"`, so browsers send cookies when they fetch it (needed behind a login proxy such as Cloudflare Access).
- With the emergency switch `PWA_DISABLE_SW=true`, the app no longer shows "A new version is ready".
- Opening an API URL, such as a CSV export, in the installed app requests it once instead of twice.

### Fixed: interface and accessibility

- No more false "session expired" message and reload right after saving a quote.
- "Duplicate" and "New quote for this customer" keep their own drafts, so they never overwrite an unsaved new quote (such drafts are deleted after 30 days).
- The chosen language is remembered for a year instead of until the browser closes.
- Download PDF and Export CSV lead to the sign-in page when the session has expired, instead of failing silently.
- After deleting a quote from the list, keyboard focus moves to the next row.
- The price field no longer shows a placeholder 0 that looks like a value, empty rows at the end are dropped when saving, and longer currency codes such as IDR no longer overlap the amount.
- Contrast of at least 4.5:1 for the selected status filter's count, the expired-quote and email notices, warning badges and brand colours (including custom ones, light and dark); dark-mode brand colours are calmer.
- Undo and Retry notifications stay 10 seconds and can be clicked while a dialog is open; the send dialog explains what to do when email is not set up.
- Traditional Chinese wording: 儲存／存放 instead of 保存, and 您 throughout Settings.
- Pages with an unknown language prefix return 404 before loading any data.

### Fixed: installation, upgrades and documentation

- **Restore no longer leaves a mixed schema.** The documented restore now stops the app, recreates an empty database and runs `pg_restore --exit-on-error` into it. The old `pg_restore --clean --if-exists` kept tables and migration records of a newer version, so quotes returned errors or the next upgrade failed to start. A CI drill runs the documented commands against PostgreSQL and starts a newer release on the result.
- **Upgrade instructions that did nothing.** Every install pins an exact `QUOTE_VERSION`, so `docker compose pull && docker compose up -d` alone re-pulled the same image. The guides, the deploy bundle, the installer's summary and the release notes now say to change `QUOTE_VERSION` first (or run the installer again), and give PowerShell users a working upgrade path.
- **The installer upgrades the install you are in.** Run from an install directory, `install.sh` now uses it instead of `~/quote-system`. Before writing anything it checks the existing database: if it belongs to an install elsewhere, it names that directory (`QUOTE_DIR=…`), and it only suggests `docker volume rm` when no container uses the volume.
- **Plain HTTP stays on the server behind Caddy.** When the `https` profile is on (in `COMPOSE_PROFILES`, or Caddy started by hand), the installer sets an empty `APP_BIND` to `127.0.0.1`, so port 3000 cannot be reached around Caddy; an `APP_BIND` you set is kept, with a warning. `COMPOSE_PROFILES=https sh install.sh` turns HTTPS on for a new install. The Cloudflare Tunnel guide now says not to publish port 3000 as well.
- **The contributor `docker-compose.yaml` no longer shares the deploy bundle's database.** A clone in a folder named `quote-system` used the project name `quote-system`, the same volume as an installed bundle, so two PostgreSQL servers could run on one data directory. It is now the project `quote-system-dev`.
- **Database dumps are private.** `install.sh` makes `backups/` mode 700 (also on upgrade), and the backup service writes dumps with mode 600, owned by the owner of `backups/`.
- **Passwords that Compose changed.** `APP_PASSWORD` values with `$` or ` #` were silently shortened by Docker Compose. The docs now list the safe characters (the ones the installer accepts) and how to quote any other password.
- **Installing behind a login proxy.** The HTTPS guide lists the paths Cloudflare Access (or any other login in front of the app) must let through so the app can still be installed.
- The README describes the sign-in throttling as it works, and no longer says the Linux commands work in Windows PowerShell; it points to the PowerShell steps.

### Changed

- `deploy/.env.example` leaves `APP_BIND` empty, which still means every interface (`0.0.0.0`).
- Dependabot groups majors into one weekly pull request and skips those that need a planned migration (Next.js, React, ESLint, Tailwind CSS, TypeScript); `@types/node` stays on the Node.js 22 line used by the image and CI.
- `@types/node` follows Node.js 22 (it was 20). Removed unused packages (`date-fns`, `react-day-picker`, `tw-animate-css`, `@testing-library/*`) and declared `intl-messageformat`, which `npm run lint` uses.

### Upgrade notes

- Take a backup, then upgrade as usual. Migration `0002` runs automatically when the app starts.
- Quotes saved before 1.0.1 keep their stored totals in the quote list, the dashboard and the CSV export until they are edited and saved. Their quote page, PDF and email are calculated again with the new rounding, so for a TWD quote whose figures had cents (often the tax) the list can show a slightly different total than the document. Open and save such a quote to update it.
- Created and updated times that a non-UTC PostgreSQL server wrote before 1.0.1 stay shifted.
- `APP_HOSTS` is opt-in: nothing changes until you set it. With sign-in off and the app reached by a domain name (a NAS reverse proxy, Tailscale's `*.ts.net`, a tunnel), set `APP_PASSWORD` (recommended), or list those names in `APP_HOSTS`; until then the log shows a warning.
- Every browser counts as new for sign-in throttling until it signs in once with 1.0.1.
- Installs created with 1.0.0 have `APP_BIND=0.0.0.0` in `.env`. If you use the `https` profile, set `APP_BIND=127.0.0.1` and run `docker compose up -d`; the installer warns about it but does not change it.
- If you build from source with the root `docker-compose.yaml`, its database is now the volume `quote-system-dev_postgres_data` and starts empty. Your old data is still in `quote-system_postgres_data`: move to the deploy bundle (see "Upgrading from 0.x" below), or run `COMPOSE_PROJECT_NAME=quote-system docker compose up -d postgres` once, take a `pg_dump`, and restore it into the new stack.

## [1.0.0] - 2026-10-09

The first release meant for other businesses to install. It adds an installable app, in-app settings, optional sign-in and one-command installation, and reworks most of the interface.

### Added

- **Install in one command.** `install.sh` downloads the release bundle, verifies its checksum, creates `.env` with random database password, session secret and sign-in password, and starts everything. Running it again upgrades.
- **Deploy bundle** (`deploy/`): Docker Compose file using the prebuilt image, PostgreSQL with health checks and no published port, an optional `https` profile (Caddy, automatic certificates or its own CA, also for a bare IP address and non-default ports) and an optional `backup` profile (daily `pg_dump` with retention).
- **Installable app (PWA)**: web app manifest and icons generated from your branding, a service worker that caches static assets only, a bilingual offline page, "new version available" prompt, install button and iPhone instructions.
- **Settings page** for company details, branding uploads (logo, stamp, app icon), brand colour, quote numbering, defaults (validity, tax, notes, terms, salesperson, amount in words, PDF footer), payment details, email sender, currency, money format, time zone and the Taiwan 統編 lookup. Saved settings override `.env`.
- **Optional sign-in** with a shared password (`APP_PASSWORD`): signed 30-day session cookie, sign-in throttling, open-redirect protection; every Server Action and private route checks the session.
- **Dashboard** with open pipeline, accepted this month, 90-day acceptance rate, drafts, quotes expiring within 7 days, recent quotes and a setup checklist.
- **Customer directory** with quote count, accepted total and last quote, plus "new quote for this customer".
- **Quote editor**: live A4 preview with fit-to-width scaling and click-to-edit, item descriptions, units, decimal quantities, reordering and duplicating lines, product and customer suggestions from past quotes, discount (amount or percentage), untaxed other fees, validity and payment-term presets, draft autosave with restore, unsaved-changes guard, Ctrl/⌘+S, server validation errors shown on the fields.
- **Quote page**: status changes (draft, sent, accepted, rejected; expired is derived from the validity date), activity timeline, duplicate, print, share (with the PDF where the device supports it), send dialog with editable recipient, CC and message.
- **Quotes list**: search, status filters with counts, sorting, CSV export (UTF-8 with BOM for Excel), mobile cards.
- **Configurable quote numbers** such as `QT-{YYYY}{MM}{DD}-{SEQ:3}` or with the ROC year `{ROC}`, race-safe under concurrent saves.
- **Amount in words** for TWD (新台幣壹萬貳仟參佰元整).
- **PDF** in English or Chinese via `/api/quotes/<id>/pdf?lang=`, with bold headings, CJK line breaking and a small cache.
- **Health check** at `/api/health`, used by Docker, Compose and the homelab deploy.
- **Database migrations run automatically on start**, serialised with a PostgreSQL advisory lock; `SKIP_DB_MIGRATIONS=true` turns this off.
- **Multi-arch Docker image** (linux/amd64, linux/arm64) with OCI labels, provenance and SBOM; version tags `1.0.0`, `1.0`, `1` and `latest`.
- **CI**: migration check, lint, typecheck, unit and integration tests against PostgreSQL, standalone boot test, Playwright smoke tests on desktop and 375 px mobile, release job with the deploy bundle and `SHA256SUMS`; Dependabot.
- **Documentation**: rewritten READMEs (English and Traditional Chinese), guides for HTTPS and installing the app, backup and restore, Synology and QNAP, and Docker Desktop; `THIRD_PARTY_NOTICES.md`.

### Changed

- **Money columns are `bigint` cents** (they were `integer`, which capped totals at about 21 million) and quantities are `numeric(12,3)` so they can be fractional; totals are computed with integer arithmetic. `drizzle/0001` widens existing columns in place.
- The interface was redesigned for phones and desktops: top navigation with a bottom tab bar on phones, light and dark themes, skeleton loading states, empty states and accessible forms.
- Payment method, shipping method and shipping date are labelled **Payment terms**, **Delivery method** and **Delivery date** (付款條件、交貨方式、交貨日期).
- The PDF moved from `/<locale>/quotes/<id>/pdf` to `/api/quotes/<id>/pdf`.
- The Docker image runs as the built-in `node` user (uid 1000) with read-only application files, and is about 20% smaller: 77 MB to download for amd64 (no sharp/libvips, no TypeScript at runtime).
- The `latest` image tag now means the newest release, not the head of `main` (use `main` or `sha-<commit>` for development builds).
- The development `docker-compose.yaml` binds PostgreSQL to 127.0.0.1 only and waits for health checks.
- Branding images can be uploaded in Settings; files in `branding/` still work as a fallback.

### Removed

- `npm run db:push` and the deploy job's `drizzle-kit push` step: the app applies committed migrations itself, and pushing the schema first would make the next migration fail. Use `npm run db:generate` after changing `db/schema.ts`.

### Security

- `.dockerignore` keeps `.env` and other local files out of the image (a standalone build used to copy `.env` into it).
- Security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `frame-ancestors`, `Permissions-Policy`), no `X-Powered-By`.
- Rate limits on email sending, VAT lookups and sign-in; uploads are checked by content (PNG/JPEG magic bytes) and size.
- Unknown dotted paths and malformed quote IDs return 404 before any page renders.

### Upgrading from 0.x

1. Back up the database first (`pg_dump`, see [docs/deploy/backup.md](docs/deploy/backup.md)).
2. Start the new version: migrations upgrade databases created by `drizzle-kit push` in place and keep existing quotes.
3. If you used the old root `docker-compose.yaml`, your data volume is kept. The deploy bundle requires `POSTGRES_PASSWORD`: set it to the password your database already uses (`postgres` with the old compose file), or change it as described in the backup guide.
4. If you mount `branding/`, make sure the files are readable by uid 1000 (the image no longer runs as uid 1001).
5. Links to the old PDF URL need to point to `/api/quotes/<id>/pdf`.

[Unreleased]: https://github.com/sychen6192/quote-system/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/sychen6192/quote-system/releases/tag/v1.1.1
[1.1.0]: https://github.com/sychen6192/quote-system/releases/tag/v1.1.0
[1.0.2]: https://github.com/sychen6192/quote-system/releases/tag/v1.0.2
[1.0.1]: https://github.com/sychen6192/quote-system/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/sychen6192/quote-system/releases/tag/v1.0.0
