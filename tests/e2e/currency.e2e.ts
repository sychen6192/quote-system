import { expect, test, type Page } from "@playwright/test";
import dashboard from "../../messages/en/Dashboard.json";
import form from "../../messages/en/QuoteForm.json";
import { collectProblems, expectNoHorizontalOverflow, expectNoProblems, settle } from "./helpers";

test("a quote in another currency keeps it everywhere, and is never added to the others", async ({
  page,
}, testInfo) => {
  const problems = collectProblems(page);
  const company = `E2E currency ${testInfo.project.name} ${Date.now()}`;
  const currency = (on: Page) => on.getByRole("combobox", { name: form.fields.currency, exact: true });
  const save = page.getByRole("button", { name: /^Save( changes| quote)?$/ }).filter({ visible: true }).first();

  await page.goto("/en/quotes/new");
  await expect(currency(page)).toHaveText("TWD");
  await page.locator('[name="companyName"]').fill(company);
  const salesperson = page.locator('[name="salesperson"]');
  if ((await salesperson.inputValue()) === "") await salesperson.fill("E2E Sales");
  await page.locator('[name="items.0.productName"]').fill("Currency probe");
  await page.locator('[name="items.0.unitPrice"]').fill("1234.56");
  await page.locator('[name="taxRate"]').fill("0");
  await currency(page).click();
  await page.getByRole("option", { name: /^USD/ }).click();
  await expect(page.getByText(form.currency.changed.replace("{currency}", "USD"))).toBeVisible();
  await expect(currency(page)).toBeFocused();
  await expectNoHorizontalOverflow(page, "form in USD");
  await save.click();

  await page.waitForURL(/\/en\/quotes\/\d+$/);
  // To the cent, where NT$ would have been rounded to 1,235.
  await expect(page.getByText("US$1,234.56").filter({ visible: true }).first()).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").pop();
  expect((await page.request.get(`/api/quotes/${id}/pdf?locale=en`)).headers()["content-type"]).toContain("application/pdf");

  await page.goto(`/en/quotes?q=${encodeURIComponent(company)}`);
  await expect(page.locator(`[data-quote-id="${id}"]`).filter({ visible: true }).first()).toContainText("US$1,234.56");
  await page.goto("/en");
  await expect(page.getByText(/^Last 12 months \(TWD\)$/)).toBeVisible();
  await expect(page.getByText(dashboard.accepted.title)).toBeVisible();
  await expectNoHorizontalOverflow(page, "dashboard with two currencies");

  await page.goto(`/en/quotes/${id}/edit`);
  await expect(currency(page)).toHaveText("USD");
  await page.goto(`/en/quotes/new?customer=${encodeURIComponent(company)}`);
  await expect(currency(page)).toHaveText("USD");
  await settle(page, 300);
  expectNoProblems(problems);
});
