import { expect, test, type Page } from "@playwright/test";
import auth from "../../messages/en/Auth.json";
import common from "../../messages/en/Common.json";
import form from "../../messages/en/QuoteForm.json";
import actions from "../../messages/en/QuoteActions.json";
import { createQuote, settle } from "./helpers";

/**
 * What a page does when the server has moved on without it: an answer that got
 * lost, a session or an app version that has gone, a status that has changed.
 */

type Answer = "lost" | "refused" | "unknown action";

/** The next save on this page goes wrong in this way; everything else is left alone. */
async function nextSave(page: Page, answer: Answer): Promise<void> {
  let done = false;
  await page.route(/\/en\/quotes\/(new|\d+\/edit)(\?|$)/, async (route) => {
    const request = route.request();
    // Suggestion searches go to the same address.
    if (done || request.method() !== "POST" || !request.postData()?.includes('"salesperson"')) return route.fallback();
    done = true;
    // By a reverse proxy, or a server in trouble.
    if (answer === "refused") return route.fulfill({ status: 403, contentType: "text/html", body: "<h1>Forbidden</h1>" });
    if (answer === "unknown action") {
      return route.continue({ headers: { ...request.headers(), "next-action": "40" + "0".repeat(40) } });
    }
    // The server does as it is told, and the connection breaks before it can say so.
    await route.fetch();
    await route.abort("connectionreset");
  });
}

const save = (page: Page) =>
  page.getByRole("button", { name: /^Save( changes| quote)?$/ }).filter({ visible: true }).first().click();
const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });

async function fillQuote(page: Page, company: string) {
  await page.goto("/en/quotes/new");
  await page.locator('[name="companyName"]').fill(company);
  const salesperson = page.locator('[name="salesperson"]');
  if ((await salesperson.inputValue()) === "") await salesperson.fill("E2E Sales");
  await page.locator('[name="items.0.productName"]').fill("Leak probe");
  await page.locator('[name="items.0.unitPrice"]').fill("100");
}

/** Types into a field of the first item, which is folded up on phones. */
async function fillItem(page: Page, field: "unitPrice" | "quantity", value: string) {
  const input = page.locator(`[name="items.0.${field}"]`);
  const folded = page.getByRole("button", { name: /^Edit item 1/ });
  await expect(input.or(folded).filter({ visible: true }).first()).toBeVisible();
  // A tap before the page has hydrated does nothing: retry it.
  await expect(async () => {
    if (!(await input.isVisible())) await folded.click({ timeout: 1_000 });
    await expect(input).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await input.fill(value);
}

const draftBanner = (page: Page) => page.getByRole("region", { name: form.banners.draftTitle });

async function expectDraft(page: Page, company: string) {
  await page.getByRole("button", { name: form.banners.restore }).click();
  await expect(page.locator('[name="companyName"]')).toHaveValue(company);
}

test.describe("saving a quote", () => {
  test.beforeEach(({ page }) => {
    page.on("dialog", (dialog) => void dialog.accept());
  });

  test("whose answer gets lost: saving again makes no second one, and is no conflict", async ({ page }, testInfo) => {
    const company = `E2E lost ${testInfo.project.name} ${Date.now()}`;
    await nextSave(page, "lost");
    await fillQuote(page, company);
    await save(page);
    await expect(toast(page, common.unreachable)).toBeVisible();
    await expect(page.locator('[name="companyName"]')).toHaveValue(company);
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    const id = Number(new URL(page.url()).pathname.split("/").pop());

    await page.goto(`/en/quotes?q=${encodeURIComponent(company)}`);
    await expect(page.locator("[data-quote-id]").filter({ visible: true })).toHaveCount(1);

    await page.unrouteAll();
    await nextSave(page, "lost");
    await page.goto(`/en/quotes/${id}/edit`);
    await page.locator('[name="title"]').fill("Second edition");
    await save(page);
    await expect(toast(page, common.unreachable)).toBeVisible();
    await save(page);
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
    await expect(page.getByText("Second edition").filter({ visible: true }).first()).toBeVisible();
  });

  test("that is refused on its way: the page stays, and saving again works", async ({ page }, testInfo) => {
    const company = `E2E refused ${testInfo.project.name} ${Date.now()}`;
    await nextSave(page, "refused");
    await fillQuote(page, company);
    let reloaded = false;
    page.on("domcontentloaded", () => (reloaded = true));
    await save(page);
    await expect(toast(page, common.failed)).toBeVisible();
    // A reload would follow 1.2 s after its message.
    await page.waitForTimeout(1_500);
    expect(reloaded).toBe(false);
    await expect(page.locator('[name="companyName"]')).toHaveValue(company);
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
  });

  // [id, title] of the quotes of this customer, the newest first
  async function quotesOf(page: Page, company: string): Promise<[number, string][]> {
    await page.goto(`/en/quotes?q=${encodeURIComponent(company)}`);
    const rows = page.locator("[data-quote-id]").filter({ visible: true });
    await expect(rows.first()).toBeVisible();
    const ids = await rows.evaluateAll((all) => all.map((row) => Number(row.getAttribute("data-quote-id"))));
    const quotes: [number, string][] = [];
    for (const id of ids) {
      await page.goto(`/en/quotes/${id}/edit`);
      quotes.push([id, await page.locator('[name="title"]').inputValue()]);
    }
    return quotes;
  }

  test("whose answer gets lost, and then the page is loaded again: the draft is still that quote", async ({ page }, testInfo) => {
    const company = `E2E lost and reloaded ${testInfo.project.name} ${Date.now()}`;
    await nextSave(page, "lost");
    await fillQuote(page, company);
    await save(page);
    await expect(toast(page, common.unreachable)).toBeVisible();
    await page.reload();
    await expectDraft(page, company);
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    expect(await quotesOf(page, company)).toHaveLength(1);
  });

  test("whose answer gets lost, and then something is changed: asks which quote is meant", async ({ page }, testInfo) => {
    const company = `E2E lost and changed ${testInfo.project.name} ${Date.now()}`;
    await nextSave(page, "lost");
    await fillQuote(page, company);
    await page.locator('[name="title"]').fill("First");
    await save(page);
    await expect(toast(page, common.unreachable)).toBeVisible();

    await page.locator('[name="title"]').fill("Second");
    await save(page);
    const dialog = page.getByRole("alertdialog", { name: form.savedBeforeDialog.title });
    const update = dialog.getByRole("button", { name: form.savedBeforeDialog.update });
    await expect(update).toBeFocused();
    await update.click();
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    const id = Number(new URL(page.url()).pathname.split("/").pop());
    expect(await quotesOf(page, company)).toEqual([[id, "Second"]]);

    await page.unrouteAll();
    await nextSave(page, "lost");
    await page.goto("/en/quotes/new");
    await fillQuote(page, company);
    await page.locator('[name="title"]').fill("Third");
    await save(page);
    await expect(toast(page, common.unreachable)).toBeVisible();
    await page.reload();
    await expectDraft(page, company);
    await page.locator('[name="title"]').fill("Fourth");
    await save(page);
    await dialog.getByRole("button", { name: form.lockedDialog.saveAsNew }).click();
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    expect((await quotesOf(page, company)).map(([, title]) => title)).toEqual(["Fourth", "Third", "Second"]);
  });

  test("whose answer gets lost, for a copy: loaded again it is that one, copied again it is another", async ({ page }, testInfo) => {
    const company = `E2E lost copy ${testInfo.project.name} ${Date.now()}`;
    const original = await createQuote(page, company);
    const loseCopy = async () => {
      await page.unrouteAll();
      await nextSave(page, "lost");
      await page.goto(`/en/quotes/new?from=${original}`);
      await save(page);
      await expect(toast(page, common.unreachable)).toBeVisible();
    };
    await loseCopy();
    await page.reload();
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    expect(await quotesOf(page, company)).toHaveLength(2);

    // It still is when something is changed first.
    await loseCopy();
    await page.reload();
    await page.locator('[name="title"]').fill("Changed");
    await save(page);
    await page
      .getByRole("alertdialog", { name: form.savedBeforeDialog.title })
      .getByRole("button", { name: form.savedBeforeDialog.update })
      .click();
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    expect((await quotesOf(page, company)).map(([, title]) => title)).toEqual(["Changed", "", ""]);

    // The same quote is copied once more, for something else.
    await loseCopy();
    await page.goto("/en/quotes");
    await page.goto(`/en/quotes/new?from=${original}`);
    await page.locator('[name="title"]').fill("Another one");
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
    expect((await quotesOf(page, company)).map(([, title]) => title)).toEqual(["Another one", "", "Changed", "", ""]);
  });

  test("that turns out to be saved, and was sent meanwhile: its draft goes to the quote", async ({ page, context }, testInfo) => {
    const company = `E2E lost and sent ${testInfo.project.name} ${Date.now()}`;
    await nextSave(page, "lost");
    await fillQuote(page, company);
    await save(page);
    await expect(toast(page, common.unreachable)).toBeVisible();
    await page.locator('[name="title"]').fill("Second edition");
    await save(page);
    const dialog = page.getByRole("alertdialog", { name: form.savedBeforeDialog.title });
    await expect(dialog).toBeVisible();

    const list = await context.newPage();
    await list.goto(`/en/quotes?q=${encodeURIComponent(company)}`);
    const row = list.locator("[data-quote-id]").filter({ visible: true }).first();
    await row.getByRole("button", { name: /^Actions for quote / }).click();
    await list.getByRole("menuitemradio", { name: "Sent" }).click();
    await expect(row.getByText("Sent", { exact: true })).toBeVisible();

    await dialog.getByRole("button", { name: form.savedBeforeDialog.update }).click();
    await page.getByRole("alertdialog", { name: form.conflictDialog.title }).getByRole("button", { name: form.conflictDialog.reload }).click();
    await page.waitForURL(/\/en\/quotes\/\d+\/edit$/, { timeout: 20_000 });
    await expect(page.locator('[name="title"]')).toHaveValue("");
    await draftBanner(page).getByRole("button", { name: form.banners.restore }).click();
    await expect(page.locator('[name="title"]')).toHaveValue("Second edition");
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });

    await page.goto("/en/quotes/new");
    await expect(page.locator('[name="companyName"]')).toHaveValue("");
    await settle(page, 300);
    await expect(draftBanner(page)).toHaveCount(0);
  });

  test("whose answer gets lost, and then the quote is opened again: there is nothing to restore", async ({ page }, testInfo) => {
    const id = await createQuote(page, `E2E lost edit ${testInfo.project.name} ${Date.now()}`);
    await nextSave(page, "lost");
    await page.goto(`/en/quotes/${id}/edit`);
    await page.locator('[name="title"]').fill("  Second edition ");
    await fillItem(page, "unitPrice", "1,250.50");
    await fillItem(page, "quantity", "2.0");
    await save(page);
    await expect(toast(page, common.unreachable)).toBeVisible();
    await page.goto(`/en/quotes/${id}/edit`);
    await expect(page.locator('[name="title"]')).toHaveValue("Second edition");
    await expect(page.locator('[name="items.0.unitPrice"]')).toHaveValue("1250.5");
    await expect(page.getByRole("button", { name: form.banners.restore })).toHaveCount(0);
  });

  test("after the app was upgraded: the page is loaded again and has what was typed", async ({ page }, testInfo) => {
    const company = `E2E upgraded ${testInfo.project.name} ${Date.now()}`;
    await nextSave(page, "unknown action");
    await fillQuote(page, company);
    const reloaded = page.waitForEvent("domcontentloaded");
    await save(page);
    await expect(toast(page, common.updated)).toBeVisible();
    await reloaded;
    await expectDraft(page, company);
    await save(page);
    await page.waitForURL(/\/en\/quotes\/\d+$/, { timeout: 20_000 });
  });

  test("after the session has expired: sign in, and what was typed is there", async ({ page, context }, testInfo) => {
    test.skip(!process.env.E2E_APP_PASSWORD, "the server has no APP_PASSWORD (set E2E_APP_PASSWORD to run)");
    const company = `E2E signed out ${testInfo.project.name} ${Date.now()}`;
    await fillQuote(page, company);
    await context.clearCookies();
    await save(page);
    await expect(toast(page, common.sessionExpired)).toBeVisible();
    await expect(page).toHaveURL(/\/en\/login\?/, { timeout: 10_000 });
    await page.getByLabel(auth.passwordLabel, { exact: true }).fill(process.env.E2E_APP_PASSWORD!);
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/en\/quotes\/new$/, { timeout: 20_000 });
    await expectDraft(page, company);
  });
});

test("what was typed into a quote is offered again when its status has changed since", async ({ page }, testInfo) => {
  page.on("dialog", (dialog) => void dialog.accept());
  const company = `E2E typed before ${testInfo.project.name} ${Date.now()}`;
  const id = await createQuote(page, company);
  const title = page.locator('[name="title"]');
  const banner = draftBanner(page);
  const setStatus = async (status: string) => {
    await page.goto(`/en/quotes?q=${encodeURIComponent(company)}`);
    const row = page.locator(`[data-quote-id="${id}"]`).filter({ visible: true }).first();
    await row.getByRole("button", { name: /^Actions for quote / }).click();
    await page.getByRole("menuitemradio", { name: status }).click();
    await expect(row.getByText(status, { exact: true })).toBeVisible();
  };

  await page.goto(`/en/quotes/${id}/edit`);
  await title.fill("Typed on the train");
  await setStatus("Sent");
  await page.goto(`/en/quotes/${id}/edit`);
  await expect(title).toHaveValue("");
  await expect(banner).toContainText("The quote was updated after that");
  // It stays when the page is left, or loaded again, without an answer.
  await page.reload();
  await expect(banner).toContainText("The quote was updated after that");

  await setStatus("Accepted");
  await page.goto(`/en/quotes/${id}/edit`);
  await page.getByRole("button", { name: form.locked.reopen }).click();
  await banner.getByRole("button", { name: form.banners.restore }).click();
  await expect(title).toHaveValue("Typed on the train");
  await save(page);
  await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
  await expect(page.getByText("Typed on the train").filter({ visible: true }).first()).toBeVisible();

  await page.goto(`/en/quotes/${id}/edit`);
  await expect(title).toHaveValue("Typed on the train");
  await expect(banner).toHaveCount(0);
});

test("what a colleague changed meanwhile stays when a draft is restored", async ({ page, context }, testInfo) => {
  context.on("dialog", (dialog) => void dialog.accept());
  const company = `E2E both typed ${testInfo.project.name} ${Date.now()}`;
  const id = await createQuote(page, company);
  const title = page.locator('[name="title"]');
  const price = page.locator('[name="items.0.unitPrice"]');
  const colleague = await context.newPage();
  const changePrice = async (to: string) => {
    await colleague.goto(`/en/quotes/${id}/edit`);
    await fillItem(colleague, "unitPrice", to);
    await save(colleague);
    await colleague.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });
  };

  // Only the title was typed: the new price is not undone.
  await page.goto(`/en/quotes/${id}/edit`);
  await title.fill("Typed on the train");
  await changePrice("120");
  await save(page);
  await page.getByRole("alertdialog", { name: form.conflictDialog.title }).getByRole("button", { name: form.conflictDialog.reload }).click();
  await expect(draftBanner(page)).toContainText("restoring adds only what you changed");
  await expect(price).toHaveValue("120");
  await draftBanner(page).getByRole("button", { name: form.banners.restore }).click();
  await expect(title).toHaveValue("Typed on the train");
  await expect(price).toHaveValue("120");
  await save(page);
  await page.waitForURL(new RegExp(`/en/quotes/${id}$`), { timeout: 20_000 });

  // Both changed the price: what was typed stands, and the banner says where to look.
  await page.goto(`/en/quotes/${id}/edit`);
  await fillItem(page, "unitPrice", "90");
  await changePrice("150");
  await page.goto(`/en/quotes/${id}/edit`);
  await expect(price).toHaveValue("150");
  await expect(draftBanner(page)).toContainText("also under Items");
  await page.reload();
  await expect(draftBanner(page)).toContainText("also under Items");
  await draftBanner(page).getByRole("button", { name: form.banners.restore }).click();
  await expect(title).toHaveValue("Typed on the train");
  await expect(price).toHaveValue("90");
});

// nginx, for one, takes no more than 1 MB unless it is told to.
test("a logo that is refused on its way: the page shows the one in use", async ({ page }) => {
  await page.route(/\/en\/settings$/, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 413, contentType: "text/html", body: "<h1>Request Entity Too Large</h1>" })
      : route.fallback()
  );
  await page.goto("/en/settings#branding");
  const branding = page.locator('[data-settings-panel="branding"]');
  // A click before the page has hydrated does nothing: retry it.
  await expect(async () => {
    const chooser = page.waitForEvent("filechooser", { timeout: 1_000 });
    await Promise.all([chooser, branding.getByRole("button", { name: /^(Upload|Replace) / }).first().click()]);
    await (await chooser).setFiles("branding-defaults/logo.png");
  }).toPass();
  await expect(toast(page, common.failed)).toBeVisible();
  await expect(branding.locator('img[src^="blob:"]')).toHaveCount(0);
});

test("a page that is behind does not override what the customer decided meanwhile", async ({ page, context }, testInfo) => {
  const company = `E2E behind ${testInfo.project.name} ${Date.now()}`;
  const id = await createQuote(page, company);
  const setStatus = async (list: Page, name: string) => {
    const row = list.locator(`[data-quote-id="${id}"]`).filter({ visible: true }).first();
    await row.getByRole("button", { name: /^Actions for quote / }).click();
    await list.getByRole("menuitemradio", { name, exact: true }).click();
    return row;
  };
  const list = `/en/quotes?q=${encodeURIComponent(company)}`;
  await page.goto(list);
  await expect((await setStatus(page, "Sent")).getByText("Sent", { exact: true })).toBeVisible();

  const behind = await context.newPage();
  await behind.goto(`/en/quotes/${id}`);
  const accept = behind.getByRole("button", { name: /^Mark (as )?accepted$/ }).filter({ visible: true });
  await expect(accept).toBeVisible();
  await settle(behind, 300);
  await expect((await setStatus(page, "Rejected")).getByText("Rejected", { exact: true })).toBeVisible();

  await accept.click();
  await expect(toast(behind, actions.status.changedMeanwhile)).toBeVisible();
  await expect(accept).toHaveCount(0);
  await expect(behind.getByText("Rejected", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.locator(`[data-quote-id="${id}"]`).filter({ visible: true }).first().getByText("Rejected", { exact: true })).toBeVisible();
});
