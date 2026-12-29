import { expect, test } from "@playwright/test";
import form from "../../messages/en/QuoteForm.json";
import list from "../../messages/en/QuotesList.json";
import { collectProblems, createQuote, expectNoHorizontalOverflow, expectNoProblems } from "./helpers";

test("an accepted quote is locked: edits become a new quote, or it goes back to draft first", async ({
  page,
}, testInfo) => {
  const problems = collectProblems(page);
  const company = `E2E locked ${testInfo.project.name} ${Date.now()}`;
  const id = await createQuote(page, company);
  const save = page.getByRole("button", { name: /^Save( changes| quote)?$/ }).filter({ visible: true }).first();
  const title = page.locator('[name="title"]');

  // Accepted in another tab while this one has it open for editing.
  await page.goto(`/en/quotes/${id}/edit`);
  await title.fill("Changed terms");
  const other = await page.context().newPage();
  await other.goto(`/en/quotes?q=${encodeURIComponent(company)}`);
  const row = other.locator(`[data-quote-id="${id}"]`).filter({ visible: true }).first();
  const menu = row.getByRole("button", { name: /^Actions for quote / });
  await menu.click();
  await other.getByRole("menuitemradio", { name: "Accepted" }).click();
  await expect(row.getByText("Accepted", { exact: true })).toBeVisible();

  await save.click();
  const dialog = page.getByRole("alertdialog", { name: form.lockedDialog.title });
  const asNew = dialog.getByRole("button", { name: form.lockedDialog.saveAsNew });
  await expect(asNew).toBeFocused();
  await asNew.click();
  await page.waitForURL((url) => /\/en\/quotes\/\d+$/.test(url.pathname) && !url.pathname.endsWith(`/${id}`));
  await expect(page.getByText("Changed terms").filter({ visible: true }).first()).toBeVisible();

  // Not deleted either.
  await menu.click();
  await other.getByRole("menuitem", { name: "Delete" }).click();
  const refusal = other.getByRole("alertdialog", { name: list.delete.accepted });
  await expect(refusal.getByRole("button")).toHaveText(["Close"]);
  await refusal.getByRole("button").click();
  await other.close();

  await page.goto(`/en/quotes/${id}/edit`);
  await expect(page.getByText(form.locked.title)).toBeVisible();
  await expectNoHorizontalOverflow(page, "locked quote");
  await page.getByRole("button", { name: form.locked.reopen }).click();
  await expect(title).toHaveValue("");
  await title.fill("Reopened");
  await save.click();
  await page.waitForURL(new RegExp(`/en/quotes/${id}$`));
  await expect(page.getByText("Reopened").filter({ visible: true }).first()).toBeVisible();
  expectNoProblems(problems);
});
