export async function register() {
  // register() is compiled for both runtimes; Node-only code (postgres, fs,
  // process.exit) stays behind this check and a dynamic import so the Edge
  // bundle never sees it.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { migrateOnBoot } = await import("./lib/db/migrate");
    await migrateOnBoot();
    // Know from the start whether people sign in with accounts, so a database
    // outage right after a restart cannot leave that question open.
    const { accountsExist } = await import("./lib/auth/accounts");
    await accountsExist();
    // Not worth refusing to start over: until it is done, quotes without a
    // currency of their own show the configured one.
    const { recordQuoteCurrencies } = await import("./services/quote-currency");
    await recordQuoteCurrencies().catch((error) => {
      console.error("[currency] could not record the currency of existing quotes:", error);
    });
  }
}
