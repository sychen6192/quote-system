// Prints a one-time link with which a user chooses a new password: the way
// back in when no administrator can sign in any more. Ships in the Docker
// image next to server.js.
//
//   docker compose exec app node password-link.mjs                          lists the users
//   docker compose exec app node password-link.mjs you@example.com
//   docker compose exec app node password-link.mjs you@example.com --admin  and makes them an administrator
//
// The link works like the ones from Settings → Users (services/users.ts).
import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";

const args = process.argv.slice(2);
const admin = args.includes("--admin");
const email = (args.find((arg) => !arg.startsWith("--")) ?? "").trim().toLowerCase();

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

async function main() {
  const url = (process.env.DATABASE_URL ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!url) return fail("DATABASE_URL is not set.");
  const sql = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
  try {
    if (email) {
      const token = randomBytes(32).toString("base64url");
      const [user] = await sql`
        update users set
          active = true,
          role = case when ${admin} then 'admin' else role end,
          link_token_hash = ${createHash("sha256").update(token).digest("hex")},
          link_expires_at = (now() at time zone 'utc') + interval '1 hour',
          updated_at = now() at time zone 'utc'
        where email = ${email}
        returning name, role`;
      if (user) {
        console.log(`Within the next hour, open this path under the address you use for Quote System`);
        console.log(`(for example http://192.168.1.20:3000/join/...) and choose a new password for ${user.name}:\n`);
        console.log(`  /join/${token}\n`);
        return;
      }
    }

    const users = await sql`select name, email, role, active from users order by role, name`;
    if (users.length === 0) {
      return fail("There are no user accounts: sign-in uses APP_PASSWORD from .env.");
    }
    if (email) fail(`Nobody has the email address ${email}.\n`);
    console.log("Usage: node password-link.mjs <email> [--admin]\n\nUsers:");
    for (const user of users) {
      console.log(`  ${user.email}  ${user.name} (${user.role}${user.active ? "" : ", deactivated"})`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
