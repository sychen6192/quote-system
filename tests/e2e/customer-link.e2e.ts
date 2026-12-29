import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import actions from "../../messages/en/QuoteActions.json";
import customerPage from "../../messages/en/CustomerPage.json";
import detail from "../../messages/en/QuoteDetail.json";
import { collectProblems, createQuote, expectNoHorizontalOverflow, expectNoProblems } from "./helpers";

const link = actions.link;

async function openLinkDialog(page: Page, testInfo: TestInfo) {
  if (testInfo.project.name === "mobile") {
    await page.getByRole("button", { name: actions.more, exact: true }).last().click();
    await page.getByRole("dialog").getByRole("button", { name: actions.customerLink }).click();
  } else {
    await page.getByRole("button", { name: actions.customerLink }).click();
  }
  const dialog = page.getByRole("dialog", { name: link.title });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function createLink(page: Page, testInfo: TestInfo): Promise<string> {
  const dialog = await openLinkDialog(page, testInfo);
  await dialog.getByRole("button", { name: link.create }).click();
  const url = await dialog.getByLabel(link.address).inputValue();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  return url;
}

/** The customer's own device: same screen, no session. */
async function customerDevice(browser: Browser, testInfo: TestInfo) {
  const { viewport, isMobile, hasTouch } = testInfo.project.use;
  const context = await browser.newContext({
    viewport,
    isMobile,
    hasTouch,
    locale: "en-US",
    storageState: { cookies: [], origins: [] },
  });
  return context.newPage();
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).filter({ visible: true });

test.describe("customer link", () => {
  test.skip(!process.env.E2E_APP_PASSWORD, "the server has no APP_PASSWORD (set E2E_APP_PASSWORD to run)");

  test("a customer signs what they have read, and the quote is won", async ({ page, browser }, testInfo) => {
    const id = await createQuote(page, `E2E signs ${testInfo.project.name} ${Date.now()}`);
    const url = await createLink(page, testInfo);

    const customer = await customerDevice(browser, testInfo);
    const problems = collectProblems(customer);
    const opened = customer.waitForResponse((res) => res.url().endsWith("/view"));
    await customer.goto(url);
    await opened;
    await expect(customer.getByText("Leak probe").filter({ visible: true }).first()).toBeVisible();
    await expect(customer.getByText("$105").filter({ visible: true }).first()).toBeVisible();
    await expectNoHorizontalOverflow(customer, "customer page");
    // Their device, not ours: nothing of the app itself is there.
    await expect(customer.getByRole("navigation")).toHaveCount(0);

    // Edited while they were reading: they have to look again.
    await page.goto(`/en/quotes/${id}/edit`);
    await page.locator('[name="title"]').fill("Second edition");
    await page.getByRole("button", { name: /^Save( changes| quote)?$/ }).filter({ visible: true }).first().click();
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`));

    const dialog = customer.getByRole("dialog");
    const accept = async () => {
      // The dialog of the first try closes with an animation, and has the same button.
      await expect(dialog).toBeHidden();
      await button(customer, customerPage.accept.open).click();
      await dialog.getByLabel(customerPage.accept.name).fill("Lin Chia-jung");
      const pad = (await dialog.getByRole("img").boundingBox())!;
      await customer.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.6);
      await customer.mouse.down();
      await customer.mouse.move(pad.x + pad.width * 0.5, pad.y + pad.height * 0.2, { steps: 5 });
      await customer.mouse.move(pad.x + pad.width * 0.8, pad.y + pad.height * 0.7, { steps: 5 });
      await customer.mouse.up();
      await dialog.getByRole("button", { name: customerPage.accept.submit, exact: true }).click();
    };
    await accept();
    await expect(customer.getByText(customerPage.errors.changed)).toBeVisible();
    await expect(customer.getByText("Second edition").filter({ visible: true }).first()).toBeVisible();
    expect(problems.splice(0)).toEqual([expect.stringMatching(/^http 409: POST .*\/answer$/)]);

    await accept();
    await expect(customer.getByRole("status").filter({ hasText: customerPage.accepted })).toContainText("Lin Chia-jung");
    await expect(button(customer, customerPage.accept.open)).toHaveCount(0);
    const download = customer.waitForEvent("download");
    await customer.getByRole("link", { name: customerPage.downloadPdf }).click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
    expectNoProblems(problems);

    await page.reload();
    const answer = page.locator("section, article, div").filter({ has: page.getByRole("heading", { name: detail.answer.accepted }) }).last();
    await expect(answer).toContainText("Lin Chia-jung");
    await expect(answer.locator("svg path")).toHaveCount(1);
    await customer.context().close();

    // From here on it takes a decision to touch it.
    const setDraft = async () => {
      await expect(page.getByRole("alertdialog")).toBeHidden();
      if (testInfo.project.name === "mobile") {
        await page.getByRole("button", { name: actions.more, exact: true }).last().click();
        await page.getByRole("dialog").getByRole("button", { name: "Draft", exact: true }).click();
      } else {
        await page.getByRole("button", { name: new RegExp(`^${actions.status.change}`) }).click();
        await page.getByRole("menuitemradio", { name: "Draft" }).click();
      }
      const question = page.getByRole("alertdialog", { name: actions.status.signed.title.replace("{name}", "Lin Chia-jung") });
      await expect(question).toBeVisible();
      return question;
    };
    await (await setDraft()).getByRole("button", { name: "Cancel" }).click();
    await expect(answer).toBeVisible();
    await (await setDraft()).getByRole("button", { name: actions.status.change }).click();
    await expect(answer).toHaveCount(0);
    await expect(page.getByText("Draft", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  });

  test("a customer declines with a reason; a link that is turned off stays off", async ({ page, browser }, testInfo) => {
    await createQuote(page, `E2E declines ${testInfo.project.name} ${Date.now()}`);
    const url = await createLink(page, testInfo);
    const customer = await customerDevice(browser, testInfo);
    await customer.goto(url);
    await button(customer, customerPage.decline.open).click();
    const dialog = customer.getByRole("dialog");
    await dialog.getByLabel(customerPage.decline.comment).fill("Over our budget");
    await dialog.getByRole("button", { name: customerPage.decline.submit, exact: true }).click();
    await expect(customer.getByRole("status").filter({ hasText: customerPage.declined })).toBeVisible();

    await page.reload();
    await expect(page.getByText("Over our budget").first()).toBeVisible();

    const linkDialog = await openLinkDialog(page, testInfo);
    await linkDialog.getByRole("button", { name: link.remove }).click();
    await linkDialog.getByRole("button", { name: link.remove }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: link.removed })).toBeVisible();
    await customer.goto(url);
    await expect(customer.getByRole("heading", { name: customerPage.gone.title })).toBeVisible();
    await customer.context().close();
  });

  test("a page that is behind does not undo the customer's answer", async ({ page, browser, context }, testInfo) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const id = await createQuote(page, `E2E said no ${testInfo.project.name} ${Date.now()}`);
    const status = (on: Page, name: string) => on.getByText(name, { exact: true }).filter({ visible: true }).first();
    // Still says "Draft", and knows of no link.
    const behind = await context.newPage();
    await behind.goto(`/en/quotes/${id}`);
    const dialog = await openLinkDialog(behind, testInfo);

    const url = await createLink(page, testInfo);
    const customer = await customerDevice(browser, testInfo);
    await customer.goto(url);
    await button(customer, customerPage.decline.open).click();
    await customer.getByRole("dialog").getByRole("button", { name: customerPage.decline.submit, exact: true }).click();
    await expect(customer.getByRole("status").filter({ hasText: customerPage.declined })).toBeVisible();

    await dialog.getByRole("button", { name: link.create }).click();
    await expect(behind.locator("[data-sonner-toast]").filter({ hasText: actions.status.changedMeanwhile })).toBeVisible();
    await expect(dialog.getByText(link.closed.rejected)).toBeVisible();
    await customer.reload();
    await expect(button(customer, customerPage.accept.open)).toHaveCount(0);

    // Now it is meant: the customer is asked again.
    await dialog.getByRole("button", { name: link.copy, exact: true }).click();
    await expect(dialog.getByText(link.closed.rejected)).toHaveCount(0);
    await behind.keyboard.press("Escape");
    await expect(status(behind, "Sent")).toBeVisible();
    await customer.reload();
    await expect(button(customer, customerPage.accept.open)).toBeVisible();
    await customer.context().close();
  });

  test("a link opens for the customer once it is handed over, and says when it is no use", async ({ page, browser, context }, testInfo) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const id = await createQuote(page, `E2E hands over ${testInfo.project.name} ${Date.now()}`);
    const url = await createLink(page, testInfo);
    const status = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true }).first();
    const customer = await customerDevice(browser, testInfo);
    const answerable = button(customer, customerPage.accept.open);

    // Back to draft, or declined: the same link works again as soon as it is copied.
    for (const [name, notice] of [
      ["Draft", link.closed.draft],
      ["Rejected", link.closed.rejected],
    ]) {
      if (testInfo.project.name === "mobile") {
        await page.getByRole("button", { name: actions.more, exact: true }).last().click();
        await page.getByRole("dialog").getByRole("button", { name, exact: true }).click();
      } else {
        await page.getByRole("button", { name: new RegExp(`^${actions.status.change}`) }).click();
        await page.getByRole("menuitemradio", { name }).click();
      }
      await expect(status(name)).toBeVisible();
      await customer.goto(url);
      await expect(customer.getByRole("heading").first()).toBeVisible();
      await expect(answerable).toHaveCount(0);

      const dialog = await openLinkDialog(page, testInfo);
      await expect(dialog.getByText(notice)).toBeVisible();
      await dialog.getByRole("button", { name: link.copy, exact: true }).click();
      await expect(dialog.getByText(notice)).toHaveCount(0);
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(status("Sent")).toBeVisible();
      await customer.reload();
      await expect(answerable).toBeVisible();
    }

    // Too late to accept: staff hear it before the customer does.
    await page.goto(`/en/quotes/${id}/edit`);
    await page.locator('[name="issuedDate"]').fill("2024-01-01");
    await page.locator('[name="validUntil"]').fill("2024-01-31");
    await page.getByRole("button", { name: /^Save( changes| quote)?$/ }).filter({ visible: true }).first().click();
    await page.waitForURL(new RegExp(`/en/quotes/${id}$`));
    const dialog = await openLinkDialog(page, testInfo);
    await expect(dialog.getByText(link.expired)).toBeVisible();
    await dialog.getByRole("link", { name: link.extend }).click();
    await page.waitForURL(new RegExp(`/en/quotes/${id}/edit$`));
    await customer.context().close();
  });
});

test("without a sign-in there are no customer links, and the dialog says why", async ({ page }, testInfo) => {
  test.skip(!!process.env.E2E_APP_PASSWORD, "sign-in is on");
  await createQuote(page, `E2E open ${testInfo.project.name} ${Date.now()}`);
  const dialog = await openLinkDialog(page, testInfo);
  await expect(dialog.getByText(link.blocked.signInOff)).toBeVisible();
  await expect(dialog.getByRole("button", { name: link.create })).toHaveCount(0);
});
