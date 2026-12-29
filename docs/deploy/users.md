# User accounts

[繁體中文](users.zh-TW.md)

A new installation has one password that everyone shares (`APP_PASSWORD` in `.env`). With user accounts, each person signs in with their own email address and password, the activity log of a quote shows who did what, and someone who leaves can be shut out without a new password for everyone else.

## Switching to user accounts

1. `AUTH_SECRET` in `.env` must be set. The installer does that; otherwise add one (`openssl rand -hex 32`) and restart with `docker compose up -d`.
2. Open **Settings → Users**, press **Set up user accounts** and enter your name, email address and a password of at least 10 characters. You are now an administrator and stay signed in.
3. From this moment `APP_PASSWORD` opens nothing any more, and everyone else has to sign in with an account. Add them on the same page.

There is no way back to the shared password in the app. Quotes, customers and settings are the same before and after.

## Roles

| | Quotes, customers, export | Settings, users, changing the price list |
|---|---|---|
| Member | yes | no |
| Administrator | yes | yes |

An administrator cannot deactivate, delete or demote themselves, so one is always left.

## Adding someone

**Add user** creates a link with which the new user chooses a password. If [sending email](email.md) is set up, the link is sent to them; it is also shown once, to pass on in a message of your own. It works once and for 7 days. Correcting the email address cancels the link that went to the old one; make a new link then. An administrator never sees or sets anybody else's password.

The activity log knows people by name, so two accounts cannot have the same one.

## Forgotten passwords and people who leave

- **Forgotten password:** if [sending email](email.md) is set up, the sign-in page has **Forgot password?**, which sends a link to the person's own address. It works once and for an hour. Otherwise, or if no email arrives, an administrator can make one: ⋯ → **Password reset link**, valid for 24 hours. Until a link is used, the old password keeps working.
- **Lost phone:** the owner signs in elsewhere and presses **Sign out other devices** under **My account**. Changing the password does the same.
- **Someone leaves:** ⋯ → **Deactivate** (or **Delete**) signs them out everywhere at once. Their last name in the app stays in the activity log.

## When no administrator can sign in

On the server, in the directory with `docker-compose.yml`:

```sh
docker compose exec app node password-link.mjs you@example.com
```

It prints a path such as `/join/…`. Open it within an hour under the address you use for the app and choose a new password. Without an email address the command lists the users; `--admin` after the address also makes that user an administrator.
