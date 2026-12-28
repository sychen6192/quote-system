import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { collectProblems, draftBanner, expectNoProblems, settle } from "./helpers";

/**
 * Regression tests for UI bugs found in review (Wave C). Each one creates the
 * data it needs, so they run against any database.
 */

const AXE = fs.readFileSync(path.join(process.cwd(), "node_modules/axe-core/axe.min.js"), "utf8");

async function fillQuote(page: Page, company: string, item = "Widget", price = "100") {
  await page.locator('[name="companyName"]').fill(company);
  const salesperson = page.locator('[name="salesperson"]');
  if ((await salesperson.inputValue()) === "") await salesperson.fill("E2E Sales");
  await page.locator('[name="items.0.productName"]').fill(item);
  await page.locator('[name="items.0.unitPrice"]').fill(price);
}

async function createQuote(page: Page, company: string, dates?: { issued: string; validUntil: string }) {
  await page.goto("/en/quotes/new");
  await fillQuote(page, company);
  if (dates) {
    await page.locator('[name="issuedDate"]').fill(dates.issued);
    await page.locator('[name="validUntil"]').fill(dates.validUntil);
  }
  await page.keyboard.press("Control+s");
  await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
  return Number(new URL(page.url()).pathname.split("/").pop());
}

/** Text of every toast shown from now on, including ones that already left. */
async function recordToasts(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await page.exposeFunction("__recordToast", (text: string) => seen.push(text));
  await page.addInitScript(() => {
    new MutationObserver(() => {
      document.querySelectorAll<HTMLElement>("[data-sonner-toast]").forEach((toast) => {
        if (toast.dataset.recorded) return;
        toast.dataset.recorded = "1";
        (window as unknown as { __recordToast(text: string): void }).__recordToast(toast.textContent ?? "");
      });
    }).observe(document, { childList: true, subtree: true });
  });
  return seen;
}

test.describe("quote editor", () => {
  test.beforeEach(({ page }) => {
    page.on("dialog", (dialog) => void dialog.accept());
  });

  // Saving navigates away while the item-name suggestion search is still in
  // flight; its aborted request used to be reported as an expired session
  // (toast + hard reload) on servers without a password.
  test("saving straight after typing in a suggestion field never reports an expired session", async ({ page }) => {
    const toasts = await recordToasts(page);
    await page.goto("/en/quotes/new");
    await fillQuote(page, `E2E race ${Date.now()}`, "");
    const name = page.locator('[name="items.0.productName"]');
    await name.click();
    await name.pressSequentially("Wid", { delay: 20 });
    // Let the 200 ms debounce fire the search, then save at once.
    await page.waitForTimeout(210);
    await page.keyboard.press("Control+s");
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    await page.waitForTimeout(2_000);
    expect(toasts.filter((text) => /session/i.test(text))).toEqual([]);
    await expect(page).toHaveURL(/\/en\/quotes\/\d+$/);
  });

  // Enter in the last price adds a row (the hint says so); an untouched row
  // must not block saving with "required" errors on fields that looked like 0.
  // iOS Safari gave date inputs native chrome and an intrinsic min-width, so
  // the issue/valid-until fields stuck out of their card on phones. Chromium
  // never showed it; assert the reset that prevents it is applied and that the
  // fields stay inside their card and as tall as the other inputs.
  test("date fields size like the other inputs and stay inside their card", async ({ page }) => {
    await page.goto("/en/quotes/new");
    const salespersonInput = page.locator('[name="salesperson"]');
    await expect(salespersonInput).toBeVisible();
    for (const name of ["issuedDate", "validUntil"]) {
      const input = page.locator(`[name="${name}"]`);
      await expect(input).toBeVisible();
      const style = await input.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { appearance: cs.appearance, minWidth: cs.minWidth };
      });
      expect(style).toEqual({ appearance: "none", minWidth: "0px" });

      const box = await input.boundingBox();
      const card = await input.evaluate((el) => {
        const r = (el.closest("section, [data-slot=card], .rounded-xl") ?? el.parentElement!).getBoundingClientRect();
        return { right: r.right };
      });
      const salesperson = await salespersonInput.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(card.right + 0.5);
      expect(Math.abs(box!.height - salesperson!.height)).toBeLessThanOrEqual(1);
    }
  });

  test("moving the quote date moves valid-until by the same number of days", async ({ page }) => {
    await page.goto("/en/quotes/new");
    const issued = page.locator('[name="issuedDate"]');
    const validUntil = page.locator('[name="validUntil"]');
    // The default 30 days follow the quote date, also when it is typed before the page has hydrated.
    await issued.fill("2026-03-10");
    await expect(validUntil).toHaveValue("2026-04-09");
    await validUntil.fill("2026-03-24");
    await issued.fill("2026-03-15");
    await expect(validUntil).toHaveValue("2026-03-29");
    // Changing valid-until itself leaves the quote date alone.
    await validUntil.fill("2026-04-30");
    await expect(issued).toHaveValue("2026-03-15");
  });

  test("on a phone, filled-in lines fold to a summary and open on a tap", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "lines are cards on narrow screens only");
    const id = await createQuote(page, `E2E fold ${Date.now()}`);
    await page.goto(`/en/quotes/${id}/edit`);
    const summary = page.getByRole("button", { name: "Edit item 1: Widget" });
    const name = page.locator('[name="items.0.productName"]');
    await expect(summary).toBeVisible();
    await expect(name).toBeHidden();
    // A tap before the page has hydrated does nothing: retry it.
    await expect(async () => {
      await summary.click({ timeout: 1_000 });
      await expect(name).toBeVisible({ timeout: 500 });
    }).toPass();
    await expect(page.getByRole("button", { name: "Item 1", exact: true })).toBeFocused();

    // A new line gets the screen: the filled-in one folds again, with its figures.
    await page.locator('[name="items.0.quantity"]').fill("3");
    await page.getByRole("button", { name: "Add item" }).click();
    await expect(summary).toContainText("3 × $100");
    await expect(summary).toContainText("$300");
    await expect(page.locator('[name="items.1.productName"]')).toBeFocused();
    // Saving drops the blank line and keeps what the folded one holds.
    await page.keyboard.press("Control+s");
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
  });

  test("Save drops a blank row added with Enter", async ({ page }) => {
    await page.goto("/en/quotes/new");
    await fillQuote(page, `E2E blank row ${Date.now()}`, "Free installation", "0");
    await page.locator('[name="items.0.unitPrice"]').press("Enter");
    await expect(page.locator('[name="items.1.productName"]')).toBeVisible();
    await expect(page.locator('[name="items.1.unitPrice"]')).not.toHaveAttribute("placeholder", "0");
    await page.keyboard.press("Control+s");
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
  });

  // react-hook-form >= 7.81 re-validates the list on append while it holds a
  // list-wide error, which flagged the new blank row "required" at once.
  test("Add item after a list-wide error leaves the new row clean", async ({ page }) => {
    await page.goto("/en/quotes/new");
    await fillQuote(page, `E2E too large ${Date.now()}`, "Everything", "999999999999");
    await page.locator('[name="items.0.quantity"]').fill("999999999");
    await page.keyboard.press("Control+s");
    const tooLarge = page.getByText("The quote total is too large.");
    await expect(tooLarge).toBeVisible();

    await page.getByRole("button", { name: "Add item" }).click();
    const newName = page.locator('[name="items.1.productName"]');
    await expect(newName).toBeVisible();
    await expect(newName).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.locator('[name="items.1.unitPrice"]')).not.toHaveAttribute("aria-invalid", "true");

    // Save drops the blank row and reports the total again.
    await page.keyboard.press("Control+s");
    await expect(tooLarge).toBeVisible();
    await expect(newName).toHaveCount(0);
  });
});

test.describe("while the page is still loading", () => {
  // It would hand out its own copies of the scripts that are held back here.
  test.use({ serviceWorkers: "block" });

  /** Opens a page whose scripts wait for `load`; `isReady` says whether they have run. */
  async function openSlowly(page: Page, path: string) {
    let load = () => {};
    const slow = new Promise<void>((resolve) => (load = resolve));
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      await slow;
      await route.continue();
    });
    await page.goto(path, { waitUntil: "commit" });
    return { load, isReady: () => page.evaluate(() => "next" in window) };
  }

  const draftSaved = (page: Page) => page.getByText(/^Draft saved/).filter({ visible: true }).first();

  test("on a phone, a line that was tapped stays open while typing", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "lines are cards on narrow screens only");
    const { load, isReady } = await openSlowly(page, "/en/quotes/new");
    const name = page.locator('[name="items.0.productName"]');
    await name.tap();
    await expect(name).toBeFocused();
    expect(await isReady()).toBe(false);
    load();
    await expect.poll(isReady).toBe(true);
    await page.waitForTimeout(500);
    await page.keyboard.type("Widget");
    await expect(name).toHaveValue("Widget");
    await expect(name).toBeFocused();
  });

  test("what was typed is kept as a draft, and is what gets saved", async ({ page }) => {
    const id = await createQuote(page, `E2E early ${Date.now()}`);
    // React puts a text that was there back into its text area as it takes over.
    await page.goto(`/en/quotes/${id}/edit`);
    await page.locator('[name="notes"]').fill("As agreed");
    await page.keyboard.press("Control+s");
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
    const { load, isReady } = await openSlowly(page, `/en/quotes/${id}/edit`);
    await page.locator('[name="title"]').fill("Typed early");
    // Its 30 days go with it.
    await page.locator('[name="issuedDate"]').fill("2031-04-06");
    await page.locator('[name="notes"]').fill("First line\nSecond line");
    expect(await isReady()).toBe(false);
    load();
    await expect(draftSaved(page)).toBeVisible();
    await expect(page.locator('[name="notes"]')).toHaveValue("First line\nSecond line");
    await page.locator('[name="phone"]').fill("02-1234-5678");
    await page.keyboard.press("Control+s");
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
    for (const text of ["Typed early", "May 6, 2031", "Second line", "02-1234-5678"]) {
      await expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible();
    }
  });

  // React puts the text it was sent into a text area once more as it takes over, and moves the cursor.
  test("somebody types on in a text area, and nothing of it gets lost", async ({ page }) => {
    const id = await createQuote(page, `E2E types on ${Date.now()}`);
    const notes = page.locator('[name="notes"]');
    await page.goto(`/en/quotes/${id}/edit`);
    await notes.fill("As agreed yesterday");
    await page.keyboard.press("Control+s");
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
    const { load, isReady } = await openSlowly(page, `/en/quotes/${id}/edit`);
    await notes.click();
    await notes.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(3, 9));
    await page.keyboard.type("dis");
    expect(await isReady()).toBe(false);
    load();
    await page.keyboard.type("cussed over the phone", { delay: 40 });
    await expect(draftSaved(page)).toBeVisible();
    await expect(notes).toHaveValue("As discussed over the phone yesterday");
    await page.keyboard.press("Control+s");
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
    await expect(page.getByText("As discussed over the phone yesterday").filter({ visible: true }).first()).toBeVisible();
  });

  test("what was typed does not replace the draft", async ({ page }) => {
    page.on("dialog", (dialog) => void dialog.accept());
    await page.goto("/en/quotes/new");
    await page.locator('[name="companyName"]').fill("E2E kept draft");
    await expect(draftSaved(page)).toBeVisible();
    const { load, isReady } = await openSlowly(page, "/en/quotes/new");
    await page.locator('[name="salesperson"]').fill("Typed early");
    expect(await isReady()).toBe(false);
    load();
    await expect(draftSaved(page)).toBeVisible();
    await page.goto("/en/quotes/new");
    await expect(draftBanner(page)).toHaveCount(2);
    await draftBanner(page).filter({ hasText: "E2E kept draft" }).getByRole("button", { name: "Restore draft" }).click();
    await expect(page.locator('[name="companyName"]')).toHaveValue("E2E kept draft");
  });

  test("what was typed into the settings can be saved", async ({ page }) => {
    const { load, isReady } = await openSlowly(page, "/en/settings");
    const website = page.locator('[name="website"]');
    await website.fill("https://early.example");
    expect(await isReady()).toBe(false);
    load();
    await expect(page.getByRole("button", { name: /^Save/ }).filter({ visible: true }).first()).toBeEnabled();
    await expect(website).toHaveValue("https://early.example");
  });

  // Radix takes the text from the list, which only the browser has.
  test("drop-downs show what is chosen", async ({ page }) => {
    const problems = collectProblems(page);
    for (const { path, name, text } of [
      { path: "/en/quotes?sort=amount_desc", name: "Sort by", text: "Highest amount" },
      { path: "/en/settings#regional", name: "Currency", text: /^([A-Z]{3}.+|Other…)$/ },
      { path: "/en/settings#regional", name: "Number format", text: /^([a-z]{2,3}\b.+|Other…)$/ },
    ]) {
      const { load, isReady } = await openSlowly(page, path);
      const trigger = page.getByRole("combobox", { name, exact: true });
      await expect(trigger).toHaveText(text);
      expect(await isReady()).toBe(false);
      load();
      await expect.poll(isReady).toBe(true);
      await settle(page);
      await expect(trigger).toHaveText(text);
      await page.unrouteAll();
      await page.goto("about:blank");
    }
    expectNoProblems(problems);
  });
});

test.describe("quotes list", () => {
  test("deleting from the row menu with the keyboard keeps focus in the page", async ({ page }) => {
    const tag = `E2E focus ${Date.now()}`;
    await createQuote(page, `${tag} A`);
    await createQuote(page, `${tag} B`);
    await page.goto(`/zh-TW/quotes?q=${encodeURIComponent(tag)}`);

    const rows = page.locator("[data-quote-row]").filter({ visible: true });
    await expect(rows).toHaveCount(2);
    await rows.first().locator("[data-row-actions]").focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "刪除" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除報價單" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "已刪除報價單" })).toBeVisible();
    await expect(rows).toHaveCount(1);

    const focus = await page.evaluate(() => ({
      body: document.activeElement === document.body,
      inMain: Boolean(document.activeElement?.closest("main")),
    }));
    expect(focus).toEqual({ body: false, inMain: true });
  });
});

test.describe("settings", () => {
  test("shows no unsaved changes on arrival", async ({ page }) => {
    await page.goto("/en/settings");
    await expect(page.locator('[name="website"]')).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(page.getByRole("button", { name: /^Save/ }).filter({ visible: true }).first()).toBeDisabled();
  });

  async function openRegional(page: Page) {
    await page.goto("/en/settings#regional");
    const trigger = page.getByRole("combobox", { name: "Currency", exact: true }).filter({ visible: true }).first();
    // Start from a listed currency (a database may hold a custom one); nothing is saved.
    await expect(page.getByRole("combobox", { name: "Time zone", exact: true })).toContainText("GMT"); // filled in after hydration
    if ((await trigger.textContent()) === "Other…") await pick(page, trigger, /^TWD/);
    return { trigger, other: page.getByLabel("Currency — Other…", { exact: true }) };
  }

  async function pick(page: Page, trigger: Locator, option: string | RegExp) {
    await trigger.click();
    await page.getByRole("option", { name: option }).click();
    await expect(page.getByRole("listbox")).toBeHidden();
  }

  // The Select handed focus back to its trigger as it closed, so a code typed
  // after picking "Other…" type-ahead-selected a listed currency instead.
  test("typing after picking Other… goes into the custom currency field", async ({ page }) => {
    const { trigger, other } = await openRegional(page);
    await pick(page, trigger, "Other…");

    // The field starts with the listed value; it is selected, so typing replaces it.
    await expect(other).toBeFocused();
    await expect(other).not.toHaveValue("");
    await page.keyboard.type("uah");
    await expect(other).toHaveValue("UAH");
    await expect(trigger).toHaveText("Other…");

    // Picking "Other…" again (no value change) also lands in the field.
    await pick(page, trigger, "Other…");
    await expect(other).toBeFocused();
    await page.keyboard.type("pln");
    await expect(other).toHaveValue("PLN");
    await expect(trigger).toHaveText("Other…");
  });

  test("after Other… by type-ahead, picking a listed value returns focus to the drop-down", async ({ page }) => {
    const { trigger, other } = await openRegional(page);
    await trigger.focus();
    await page.keyboard.press("o"); // the closed Select type-ahead-selects "Other…"
    await expect(other).toBeFocused();

    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("option", { name: "Other…" })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(page.getByRole("option", { name: /^TWD/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(trigger).toHaveText(/^TWD/);
    await expect(trigger).toBeFocused();
    await expect(other).toHaveCount(0);
  });
});

test.describe("contrast", () => {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`default theme text reaches 4.5:1 (${colorScheme})`, async ({ browser, baseURL, storageState }) => {
      const context = await browser.newContext({ baseURL, storageState, colorScheme, locale: "zh-TW" });
      const page = await context.newPage();
      // An expired quote: its notice sits on a warning tint.
      const id = await createQuote(page, `E2E expired ${Date.now()}`, { issued: "2026-01-01", validUntil: "2026-01-31" });
      for (const url of ["/zh-TW/quotes", `/zh-TW/quotes/${id}`]) {
        await page.goto(url);
        // A hovered row is tinted and its link turns the primary colour.
        await page.locator("[data-quote-row]").filter({ visible: true }).first().hover({ timeout: 2000 }).catch(() => {});
        await page.addScriptTag({ content: AXE });
        const violations = await page.evaluate(async () => {
          const axe = (window as unknown as { axe: { run(context: Document, options: object): Promise<{ violations: { nodes: { target: string[] }[] }[] }> } }).axe;
          const result = await axe.run(document, { runOnly: ["color-contrast"] });
          return result.violations.flatMap((v) => v.nodes.map((n) => n.target.join(" ")));
        });
        expect(violations, `${url} color-contrast`).toEqual([]);
      }
      await context.close();
    });
  }
});

test.describe("language", () => {
  // The chosen UI language must survive closing the browser or the installed
  // app (a session cookie is dropped on every relaunch).
  test("remembers the chosen language across restarts", async ({ browser, baseURL, storageState }) => {
    const context = await browser.newContext({ baseURL, storageState, locale: "en-US" });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page).toHaveURL(/\/en$/);
    await page.getByRole("button", { name: "Switch language to 繁體中文" }).first().click();
    await expect(page).toHaveURL(/\/zh-TW/);
    const cookie = (await context.cookies()).find((c) => c.name === "NEXT_LOCALE");
    expect(cookie?.value).toBe("zh-TW");
    expect(cookie?.expires ?? -1).toBeGreaterThan(Date.now() / 1000 + 300 * 86400);

    // A relaunch keeps only persistent cookies.
    const kept = (await context.cookies()).filter((c) => c.expires > 0);
    await context.close();
    const relaunched = await browser.newContext({ baseURL, locale: "en-US" });
    await relaunched.addCookies(kept);
    const again = await relaunched.newPage();
    await again.goto("/");
    await expect(again).toHaveURL(/\/zh-TW$/);
    await relaunched.close();
  });
});

test.describe("expired session", () => {
  test.skip(!process.env.E2E_APP_PASSWORD, "the server has no APP_PASSWORD (set E2E_APP_PASSWORD to run)");

  // The API answers 401 JSON; a bare <a download> saved it as a cancelled
  // "pdf.json" without a word. Every other action sends people to sign in.
  test("Download PDF goes to the sign-in page", async ({ page, context }) => {
    const id = await createQuote(page, `E2E download ${Date.now()}`);
    await page.goto(`/zh-TW/quotes/${id}`);
    await context.clearCookies();
    await page.getByRole("link", { name: "下載 PDF" }).filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/zh-TW\/login/, { timeout: 10_000 });
  });

  test("the sign-in page does not carry the salesperson's name or feature flags", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    const html = await (await page.request.get("/en/login")).text();
    expect(html).toContain('defaultSalesperson\\":\\"\\"');
    expect(html).toContain('mailEnabled\\":false');
    await context.close();
  });
});
