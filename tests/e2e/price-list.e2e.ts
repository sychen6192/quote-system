import { expect, test, type Page } from "@playwright/test";
import form from "../../messages/en/QuoteForm.json";
import products from "../../messages/en/Products.json";
import { collectProblems, createQuote, expectNoHorizontalOverflow, expectNoProblems, settle } from "./helpers";

const { import: importing, fields } = products;

/** The rows of the list, whichever way they are shown at this width. */
const rows = (page: Page, text: string) =>
  page.locator("main tr, main li").filter({ hasText: text }).filter({ visible: true });

async function openImport(page: Page) {
  await page.goto("/en/products");
  // The header's button, or the big one of an empty list.
  await page
    .getByRole("button", { name: new RegExp(`^(${products.importAction}|${products.empty.import})$`) })
    .first()
    .click();
  return page.getByRole("dialog", { name: importing.title });
}

/** Removes what a test added, without touching products that were there before. */
async function removeAll(page: Page, text: string) {
  await page.goto(`/en/products?q=${encodeURIComponent(text)}`);
  const menus = page.getByRole("button", { name: /^More actions for / }).filter({ visible: true });
  // The list, or that there is none: counting before it is there would find nothing to remove.
  await expect(menus.first().or(page.getByRole("heading", { name: products.noResults.title }))).toBeVisible();
  await settle(page, 200);
  for (let left = await menus.count(); left > 0; left--) {
    await menus.first().click();
    await page.getByRole("menuitem", { name: products.remove, exact: true }).click();
    await expect(menus).toHaveCount(left - 1);
  }
}

test("a price list from a spreadsheet is checked, imported and quoted from", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const problems = collectProblems(page);
  page.on("dialog", (dialog) => void dialog.accept());
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const bolt = `E2E bolt ${stamp}`;
  const training = `E2E training ${stamp}`;

  // Pasted cells: a heading, two sizes, a line without a price, one on request.
  let dialog = await openImport(page);
  await dialog.getByLabel(importing.paste).fill(
    [
      ["Price list 2027"],
      ["Item", "Thread", "Unit", "Unit price"],
      [bolt, "M3", "pcs", "NT$1,200"],
      [bolt, "M4", "pcs", "1,350.50"],
      ["— Services —"],
      [training, "", "hour", "on request"],
    ]
      .map((cells) => cells.join("\t"))
      .join("\n")
  );
  await dialog.getByRole("button", { name: importing.continue, exact: true }).click();
  // "Thread" is no title it knows, but it tells the two bolts apart.
  const status = dialog.getByRole("status");
  const description = dialog.getByRole("combobox", { name: fields.description, exact: true });
  await expect(status).toContainText("3 new");
  await expect(description).toHaveText("Thread");
  // The user has the last word on it.
  for (const [column, counts] of [[importing.noColumn, "2 new"], ["Thread", "3 new"]]) {
    await description.click();
    await page.getByRole("option", { name: column, exact: true }).click();
    await expect(status).toContainText(counts);
  }
  await expect(status).toContainText("1 row is left out");
  await expect(dialog.getByText("Row 5: No price")).toBeVisible();
  await expectNoHorizontalOverflow(page, "import dialog");
  await dialog.getByRole("button", { name: "Import 3 products" }).click();
  await expect(page.getByText("Imported: 3 new")).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("searchbox", { name: products.search.label }).fill(stamp);
  await expect(rows(page, stamp)).toHaveCount(3);
  await expect(rows(page, bolt).filter({ hasText: "M4" })).toContainText("$1,350.50");
  await expectNoHorizontalOverflow(page, "price list");

  // The same list as a file, with another price: only that changes.
  dialog = await openImport(page);
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "prices.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`Name,Description,Unit price\r\n${bolt},M3,1250\r\n${bolt},M4,"1,350.50"\r\n`),
  });
  await expect(status).toHaveText("1 updated, 1 unchanged");
  await expect(dialog.getByText("$1,200", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Import 1 product", exact: true }).click();
  await expect(page.getByText("Imported: 1 updated")).toBeVisible();

  // Quoting: the list comes first, and a size brings its own price.
  await page.goto("/en/quotes/new");
  const name = page.locator('[name="items.0.productName"]');
  const price = page.locator('[name="items.0.unitPrice"]');
  await name.fill(bolt);
  const listed = page.getByRole("group", { name: form.combobox.priceList });
  await expect(listed.getByRole("option")).toHaveCount(2);
  await listed.getByRole("option").filter({ hasText: "M4" }).click();
  await expect(price).toHaveValue("1350.5");
  await expect(page.locator('[name="items.0.description"]')).toHaveValue("M4");
  await expect(page.locator('[name="items.0.quantity"]')).toBeFocused();
  // Another choice takes the price of the first one with it.
  await name.fill(training);
  await listed.getByRole("option").filter({ hasText: training }).click();
  await expect(page.locator('[name="items.0.unit"]')).toHaveValue("hour");
  await expect(price).toHaveValue("");
  await expect(page.locator('[name="items.0.description"]')).toHaveCount(0);

  // Also on a copy of a quote: the price there belongs to what it was a copy of.
  const copied = await createQuote(page, `E2E prices ${stamp}`);
  await page.goto(`/en/quotes/new?from=${copied}`);
  const folded = page.getByRole("button", { name: "Edit item 1: Leak probe" });
  if (testInfo.project.name === "mobile") {
    // A tap before the page has hydrated does nothing: retry it.
    await expect(async () => {
      await folded.click({ timeout: 1_000 });
      await expect(name).toBeVisible({ timeout: 500 });
    }).toPass();
  }
  await expect(price).toHaveValue("100");
  await name.fill(training);
  await listed.getByRole("option").filter({ hasText: training }).click();
  await expect(name).toHaveValue(training);
  await expect(price).toHaveValue("");

  // A price that was agreed on goes back to the list.
  await price.fill("900");
  await page.getByRole("button", { name: form.items.menu.replace("{n}", "1") }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: form.priceList.save }).click();
  await expect(page.getByText(form.priceList.changed.replace("{name}", training))).toBeVisible();

  // Changing one, and taking a deletion back.
  await page.goto(`/en/products?q=${encodeURIComponent(training)}`);
  await expect(rows(page, training)).toContainText("$900");
  await page.getByRole("button", { name: training, exact: true }).filter({ visible: true }).click();
  const editing = page.getByRole("dialog", { name: products.editTitle });
  await editing.getByLabel(fields.unitPrice, { exact: true }).fill("-1");
  await editing.getByRole("button", { name: products.save, exact: true }).click();
  await expect(editing.getByRole("alert")).toBeVisible();
  await editing.getByLabel(fields.unitPrice, { exact: true }).fill("950");
  await editing.getByRole("button", { name: products.save, exact: true }).click();
  await expect(rows(page, training)).toContainText("$950");
  await page.getByRole("button", { name: products.actionsFor.replace("{name}", training) }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: products.remove, exact: true }).click();
  await expect(rows(page, training)).toHaveCount(0);
  await page.getByRole("button", { name: products.undo, exact: true }).click();
  await expect(rows(page, training)).toContainText("$950");

  await removeAll(page, stamp);
  await expect(page.getByRole("heading", { name: products.noResults.title })).toBeVisible();
  expectNoProblems(problems);
});

test("prices with tax in them or in another currency are read as what they are", async ({ page }, testInfo) => {
  const problems = collectProblems(page);
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const paste = async (rows: string[][]) => {
    const dialog = await openImport(page);
    await dialog.getByLabel(importing.paste).fill(rows.map((cells) => cells.join("\t")).join("\n"));
    await dialog.getByRole("button", { name: importing.continue, exact: true }).click();
    return dialog;
  };

  // 105 with 5% tax in it is 100 before tax, unless the user knows better.
  let dialog = await paste([["Item", "Price (incl. VAT)"], [`E2E lamp ${stamp}`, "105"]]);
  const takeOut = dialog.getByRole("switch", { name: importing.withTax, exact: true });
  const rate = dialog.getByRole("textbox", { name: importing.taxRate, exact: true });
  const line = dialog.getByRole("listitem").filter({ hasText: stamp });
  await expect(takeOut).toBeChecked();
  await expect(rate).toHaveValue("5");
  await expect(line).toContainText("$100");
  await takeOut.click();
  await expect(line).toContainText("$105");
  await expect(rate).toHaveCount(0);
  await takeOut.click();
  await rate.fill("8");
  await expect(line).toContainText("$97.22");
  await rate.fill("");
  await expect(dialog.getByRole("status")).toHaveText(importing.taxRateRange);
  await expect(line).toHaveCount(0);
  await rate.fill("5");
  await expect(line).toContainText("$100");
  await dialog.getByRole("button", { name: "Import 1 product", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Prices in thousands are multiplied, which can be switched off.
  dialog = await paste([["Item", "Price (in thousands)"], [`E2E press ${stamp}`, "1.25"]]);
  const multiply = dialog.getByRole("switch", { name: importing.multiply.replace("{scale, number}", "1,000"), exact: true });
  await expect(multiply).toBeChecked();
  await expect(line).toContainText("$1,250");
  await multiply.click();
  await expect(line).toContainText("$1.25");
  await multiply.click();
  await dialog.getByRole("button", { name: "Import 1 product", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // The column says the currency, also when another one is chosen by hand.
  const price = page.getByRole("combobox", { name: fields.unitPrice, exact: true });
  const choosePrice = async (title: string) => {
    await price.click();
    await page.getByRole("option", { name: title, exact: true }).click();
  };
  dialog = await paste([["Item", "Price (USD)", "Price (EUR)"], [`E2E bearing ${stamp}`, "12.50", "11.40"]]);
  const currency = dialog.getByRole("combobox", { name: fields.currency, exact: true });
  await choosePrice("Price (USD)");
  await expect(currency).toHaveText("USD");
  await expect(dialog.getByRole("switch")).not.toBeChecked();
  await choosePrice("Price (EUR)");
  await expect(currency).toHaveText("EUR");
  await expect(dialog.getByRole("listitem").filter({ hasText: stamp })).toContainText("€11.40");
  await expectNoHorizontalOverflow(page, "import dialog");
  await dialog.getByRole("button", { name: "Import 1 product", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Between two prices only the user can choose, whatever the second is called; what was paid for it is none of them.
  dialog = await paste([["Item", "Cost price", "Price", "Contractor"], [`E2E motor ${stamp}`, "60", "120", "90"]]);
  const save = dialog.getByRole("button", { name: "Import 1 product", exact: true });
  await expect(dialog.getByRole("status")).toHaveText(importing.choosePrice);
  await expect(price).toHaveText(importing.choosePlaceholder);
  await expect(save).toHaveCount(0);
  await choosePrice("Contractor");
  await expect(dialog.getByRole("listitem").filter({ hasText: stamp })).toContainText("$90");
  await save.click();
  await expect(dialog).toHaveCount(0);

  // A quote that was sent: numbered lines, a mark for "the same as above", tax by line, and what it comes to.
  dialog = await paste([
    ["Item", "Description", "Unit", "Price", "VAT included"],
    ["1", `E2E hose ${stamp}`, "m", "105", "yes"],
    ["2", `E2E clamp ${stamp}`, '"', "20", "no"],
    ["", "Subtotal", "", "125", ""],
    ["", "VAT 5%", "", "6.25", ""],
  ]);
  const imported = dialog.getByRole("listitem").filter({ hasText: stamp });
  await expect(imported.filter({ hasText: "E2E hose" })).toContainText("$100");
  await expect(imported.filter({ hasText: "E2E clamp" })).toContainText("$20");
  await expect(dialog.getByRole("listitem").filter({ hasText: importing.problems.notAProduct })).toHaveCount(2);
  await dialog.getByRole("button", { name: "Import 2 products", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto(`/en/products?q=${encodeURIComponent(stamp)}`);
  await expect(rows(page, "E2E lamp")).toContainText("$100");
  await expect(rows(page, "E2E press")).toContainText("$1,250");
  await expect(rows(page, "E2E bearing")).toContainText("€11.40");
  await expect(rows(page, "E2E motor")).toContainText("$90");
  await expect(rows(page, "E2E clamp")).toContainText("$20");
  await expect(rows(page, "E2E clamp").getByText("m", { exact: true })).toBeVisible();
  await removeAll(page, stamp);
  expectNoProblems(problems);
});
