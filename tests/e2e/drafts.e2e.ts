import { expect, test, type Locator, type Page } from "@playwright/test";
import auth from "../../messages/en/Auth.json";
import form from "../../messages/en/QuoteForm.json";
import { createQuote, draftBanner, save, settle, toast } from "./helpers";

/** What was typed into a quote and not saved: it stays on the device until somebody decides. */

const { restore, discard, restoredKept } = form.banners;
const field = (page: Page, name: string) => page.locator(`[name="${name}"]`);
const answer = (banner: Locator, name: string) => banner.getByRole("button", { name }).click();

test.describe("unfinished quotes", () => {
  test.beforeEach(({ page }) => {
    // "Leave this page?"
    page.on("dialog", (dialog) => void dialog.accept());
  });

  /** Opens a new quote, types, and leaves it at that. */
  async function begin(page: Page, company: string, path = "/en/quotes/new") {
    await page.goto(path);
    await field(page, "companyName").fill(company);
    await field(page, "notes").fill(`Notes for ${company}`);
  }

  test("are offered again whatever else is typed and saved meanwhile", async ({ page }, testInfo) => {
    await begin(page, "Alpha Ltd");
    await createQuote(page, `E2E beta ${testInfo.project.name} ${Date.now()}`);
    await page.goto("/en/quotes/new");
    await expect(draftBanner(page)).toHaveText([/Alpha Ltd/]);
    // One for a customer is no place for another customer's.
    await page.goto("/en/quotes/new?customer=Globex");
    await field(page, "title").fill("Typed for Globex");
    await expect(draftBanner(page)).toHaveCount(0);

    await page.goto("/en/quotes/new");
    await answer(draftBanner(page), restore);
    await expect(field(page, "companyName")).toHaveValue("Alpha Ltd");
    await expect(field(page, "notes")).toHaveValue("Notes for Alpha Ltd");
  });

  test("of the same kind are all there, and each is dealt with by itself", async ({ page }, testInfo) => {
    const original = await createQuote(page, `E2E copied ${testInfo.project.name} ${Date.now()}`);
    const copy = `/en/quotes/new?from=${original}`;
    for (const company of ["One Ltd", "Two Ltd", "Three Ltd", "Four Ltd"]) await begin(page, company, copy);
    await page.goto(copy);
    await expect(draftBanner(page)).toHaveText([/Four Ltd/, /Three Ltd/]);
    await page.getByRole("button", { name: "Show 2 more drafts" }).click();
    await expect(draftBanner(page)).toHaveText([/Four Ltd/, /Three Ltd/, /Two Ltd/, /One Ltd/]);
    await answer(draftBanner(page).filter({ hasText: "Three Ltd" }), discard);
    await expect(draftBanner(page)).toHaveCount(3);
    await answer(draftBanner(page).filter({ hasText: "One Ltd" }), restore);
    await expect(draftBanner(page)).toHaveCount(0);
    await expect(field(page, "companyName")).toHaveValue("One Ltd");
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    await page.goto(copy);
    await expect(draftBanner(page)).toHaveText([/Four Ltd/, /Two Ltd/]);
  });

  test("do not replace what was typed before one of them is restored", async ({ page }) => {
    await begin(page, "Alpha Ltd");
    await begin(page, "Beta Ltd");
    await answer(draftBanner(page), restore);
    await expect(toast(page, restoredKept)).toBeVisible();
    await expect(field(page, "companyName")).toHaveValue("Alpha Ltd");
    await page.goto("/en/quotes/new");
    await expect(draftBanner(page)).toHaveText([/Alpha Ltd/, /Beta Ltd/]);
  });

  test("in two tabs are kept apart", async ({ page, context }) => {
    const other = await context.newPage();
    other.on("dialog", (dialog) => void dialog.accept());
    await begin(page, "One Ltd");
    await begin(other, "Two Ltd");
    await field(page, "title").fill("Last typed here");
    // Each page has its own first.
    for (const [tab, company] of [[other, "Two Ltd"], [page, "One Ltd"]] as const) {
      await tab.reload();
      await expect(draftBanner(tab)).toHaveCount(2);
      await expect(draftBanner(tab).first()).toContainText(company);
    }
  });
});

test("signing out deletes what was typed, but not for whoever stays after all", async ({ page }) => {
  test.skip(!process.env.E2E_APP_PASSWORD, "the server has no APP_PASSWORD (set E2E_APP_PASSWORD to run)");
  let leaves = false;
  page.on("dialog", (dialog) => void (leaves ? dialog.accept() : dialog.dismiss()));
  const signOut = async () => {
    const asked = page.waitForEvent("dialog");
    await page.getByRole("button", { name: auth.logout }).filter({ visible: true }).first().click({ noWaitAfter: true });
    await asked;
  };
  const earlier = await page.context().newPage();
  await earlier.goto("/en/quotes/new");
  await field(earlier, "companyName").fill("Alpha Ltd");
  await settle(earlier, 700);
  await earlier.close();

  await page.goto("/en/quotes/new");
  await field(page, "companyName").fill("Beta Ltd");
  await signOut();
  await expect(field(page, "companyName")).toHaveValue("Beta Ltd");

  leaves = true;
  await page.reload();
  await expect(draftBanner(page)).toHaveText([/Beta Ltd/, /Alpha Ltd/]);
  await field(page, "companyName").fill("Gamma Ltd");
  await signOut();
  await expect(page).toHaveURL(/\/en\/login$/);
  await page.getByLabel(auth.passwordLabel, { exact: true }).fill(process.env.E2E_APP_PASSWORD!);
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => !url.pathname.endsWith("/login"), { timeout: 20_000 });
  await page.goto("/en/quotes/new");
  await settle(page, 500);
  await expect(draftBanner(page)).toHaveCount(0);
});

// The browser fills the text areas of such a page in again with what they had, once it has loaded.
test.describe("going back to a page that was changed elsewhere meanwhile", () => {
  /** Saves this text in another tab. */
  async function saveElsewhere(page: Page, path: string, name: string, text: string) {
    const other = await page.context().newPage();
    await other.goto(path);
    await field(other, name).fill(text);
    await save(other);
    await expect(other.locator("[data-sonner-toast]").filter({ hasText: /saved$/ })).toBeVisible();
    await other.close();
  }

  test("shows a quote as it is now, and does not undo it", async ({ page }, testInfo) => {
    const id = await createQuote(page, `E2E back ${testInfo.project.name} ${Date.now()}`);
    const edit = `/en/quotes/${id}/edit`;
    await saveElsewhere(page, edit, "notes", "Old notes");
    await page.goto(edit);
    await expect(field(page, "notes")).toHaveValue("Old notes");
    await settle(page, 500);
    await page.goto("/en/products");
    await saveElsewhere(page, edit, "notes", "New notes");
    await page.goBack();
    await settle(page);
    await expect(field(page, "notes")).toHaveValue("New notes");
    await field(page, "title").fill("Only this was typed");
    await save(page);
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
    for (const text of ["New notes", "Only this was typed"]) {
      await expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible();
    }
  });

  test("shows the settings as they are now", async ({ page }) => {
    const path = "/en/settings#quotes";
    const notes = field(page, "defaultNotes");
    await page.goto(path);
    const before = await notes.inputValue();
    try {
      await saveElsewhere(page, path, "defaultNotes", "Old default notes");
      await page.goto("/en/products");
      await page.goto(path);
      await expect(notes).toHaveValue("Old default notes");
      await settle(page, 500);
      await page.goto("/en/products");
      await saveElsewhere(page, path, "defaultNotes", "New default notes");
      await page.goBack();
      await settle(page);
      await expect(notes).toHaveValue("New default notes");
      // Nothing was typed.
      await expect(page.getByRole("button", { name: /^Save/ }).filter({ visible: true }).first()).toBeDisabled();
    } finally {
      await saveElsewhere(page, path, "defaultNotes", before);
    }
  });
});
