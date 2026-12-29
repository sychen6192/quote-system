import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import en from "../../messages/en/Settings.json";
import auth from "../../messages/en/Auth.json";
import account from "../../messages/en/Account.json";
import products from "../../messages/en/Products.json";
import { collectProblems, createQuote, expectNoProblems } from "./helpers";

// Turning accounts on changes who may use the server, so this project runs
// after the others (playwright.config.ts) and takes its accounts away again.
const users = en.users;
const ADMIN = { name: "E2E Admin", email: "admin@accounts.e2e.test", password: "e2e admin password" };
const MEMBER = { name: "E2E Member", email: "member@accounts.e2e.test", password: "e2e member password" };
const DATABASE_URL = process.env.DATABASE_URL;

test.skip(!DATABASE_URL, "needs DATABASE_URL, to remove the accounts again");

async function withDb<T>(work: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    return await work(sql);
  } finally {
    await sql.end();
  }
}

const removeOurs = () => withDb((sql) => sql`delete from users where email like '%@accounts.e2e.test'`);

test.beforeAll(async () => {
  await removeOurs();
  const [{ n }] = await withDb((sql) => sql<{ n: number }[]>`select count(*)::int as n from users`);
  test.skip(n > 0, "this database already has user accounts");
});

test.afterAll(async ({ browser }) => {
  await removeOurs();
  // The server notices within a few seconds; the next run must find it as it was.
  const page = await browser.newPage();
  await expect(async () => {
    await page.goto("/en/quotes");
    await expect(page.getByLabel(auth.emailLabel)).toHaveCount(0, { timeout: 100 });
  }).toPass({ timeout: 20_000 });
  await page.close();
});

async function signIn(page: Page, who: typeof ADMIN) {
  await page.getByLabel(auth.emailLabel).fill(who.email);
  await page.getByLabel(auth.passwordLabel, { exact: true }).fill(who.password);
  await page.getByRole("button", { name: auth.submit, exact: true }).click();
}

test("an administrator invites a colleague, whose work carries their name", async ({ page, browser }) => {
  const problems = collectProblems(page);

  await page.goto("/en/settings#users");
  await page.getByRole("button", { name: users.start }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(users.name, { exact: true }).fill(ADMIN.name);
  await dialog.getByLabel(users.email, { exact: true }).fill(ADMIN.email);
  await dialog.getByLabel(users.password, { exact: true }).fill(ADMIN.password);
  await dialog.getByRole("button", { name: users.first.submit }).click();
  await expect(page.getByText(users.first.done)).toBeVisible();

  await page.getByRole("button", { name: users.add }).click();
  await dialog.getByLabel(users.name, { exact: true }).fill(MEMBER.name);
  await dialog.getByLabel(users.email, { exact: true }).fill(MEMBER.email);
  await dialog.getByRole("button", { name: users.addSubmit, exact: true }).click();
  const link = await dialog.getByLabel(users.link.label, { exact: true }).inputValue();
  await dialog.getByRole("button", { name: users.link.done }).click();
  await expect(page.getByText(MEMBER.email)).toBeVisible();

  // A visitor without a session: the shared password's cookie is worth nothing any more.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const colleague = await context.newPage();
  const colleagueProblems = collectProblems(colleague);
  await colleague.goto(link);
  await colleague.getByLabel(auth.join.passwordLabel, { exact: true }).fill("short");
  await colleague.getByRole("button", { name: auth.join.submit }).click();
  await expect(colleague.getByRole("alert").filter({ hasText: "10" })).toBeVisible();
  await colleague.getByLabel(auth.join.passwordLabel, { exact: true }).fill(MEMBER.password);
  await colleague.getByRole("button", { name: auth.join.submit }).click();
  await expect(colleague).toHaveURL(/\/en$/);

  // Settings are for administrators.
  await colleague.goto("/en/settings");
  await expect(colleague).toHaveURL(/\/en\/account$/);
  await expect(colleague.getByRole("heading", { level: 1 })).toHaveText(account.title);

  // Everybody quotes from the price list, administrators keep it.
  const product = `E2E product ${Date.now()}`;
  await page.goto("/en/products");
  await page.getByRole("button", { name: products.addTitle }).first().click();
  await dialog.getByRole("textbox", { name: products.fields.name, exact: true }).fill(product);
  await dialog.getByLabel(products.fields.unitPrice, { exact: true }).fill("1200");
  await dialog.getByRole("button", { name: products.add, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await colleague.goto(`/en/products?q=${encodeURIComponent(product)}`);
  await expect(colleague.getByText(product).filter({ visible: true })).toHaveCount(1);
  await expect(colleague.getByRole("main").getByRole("button", { name: product })).toHaveCount(0);
  await expect(colleague.getByRole("button", { name: products.addTitle })).toHaveCount(0);
  await expect(colleague.getByRole("button", { name: products.importAction, exact: true })).toHaveCount(0);
  await page.goto(`/en/products?q=${encodeURIComponent(product)}`);
  await page.getByRole("button", { name: products.actionsFor.replace("{name}", product) }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: products.remove, exact: true }).click();
  await expect(page.getByRole("heading", { name: products.noResults.title })).toBeVisible();
  await page.goto("/en/settings#users");

  // The link works once.
  await colleague.goto(link);
  await expect(colleague.getByRole("heading", { name: auth.join.expired })).toBeVisible();

  await createQuote(colleague, `E2E accounts ${Date.now()}`);
  await expect(colleague.getByRole("listitem").filter({ hasText: MEMBER.name })).toBeVisible();

  // Deactivated: out at once.
  await page.getByRole("button", { name: users.menu.replace("{name}", MEMBER.name) }).click();
  await page.getByRole("menuitem", { name: users.deactivate, exact: true }).click();
  await expect(page.getByText(users.inactive, { exact: true })).toBeVisible();
  await colleague.goto("/en/quotes");
  await expect(colleague).toHaveURL(/\/en\/login/);
  await signIn(colleague, MEMBER);
  await expect(colleague.getByText(auth.errors.invalidAccount)).toBeVisible();

  // The administrator signs in like everybody else on another device, once the
  // page has filled in the address of the last try.
  await expect(colleague.getByLabel(auth.emailLabel)).toHaveValue(MEMBER.email);
  await signIn(colleague, ADMIN);
  await expect(colleague).toHaveURL(/\/en\/quotes$/);

  expectNoProblems(problems);
  expectNoProblems(colleagueProblems);
  await context.close();
});
