# Sending email

[繁體中文](email.zh-TW.md)

Quotes can go out from your own mailbox or mail server (SMTP) or through [Resend](https://resend.com). Set it up under **Settings → Email**, save, then press **Send test email**. If it fails, the message names the reason and shows what the server answered.

The password (or API key) is stored encrypted with `AUTH_SECRET` from `.env` and is never shown again. A mail password is only ever sent to the server it was entered for: when you change the server, enter the password again. If `AUTH_SECRET` is empty, set it first (`openssl rand -hex 32`) and restart: `docker compose up -d`.

## Gmail and Google Workspace

1. Turn on 2-Step Verification for the Google account.
2. [Create an app password](https://myaccount.google.com/apppasswords) and copy the 16 characters. Your normal password does not work here. If the page says app passwords are unavailable, the Workspace administrator has turned them off.
3. In Settings → Email choose **Mailbox (SMTP)**, press **Use Gmail settings**, enter your address as the user name and the app password as the password.

## Other mailboxes and mail servers

Ask your provider for the SMTP settings. Usually:

| Encryption | Port |
|---|---|
| STARTTLS | 587 |
| SSL/TLS | 465 |

"None" sends the password and the quotes unencrypted: use it only for a mail server on your own network. Leave the user name empty if that server needs no sign-in.

The certificate of the mail server has to be valid. For one signed by your own authority, mount its root certificate into the container and set `NODE_EXTRA_CA_CERTS` to its path in `docker-compose.override.yml`.

### Microsoft 365

Microsoft is [turning off SMTP with a password](https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835): from the end of December 2026 it is off by default, and administrators can switch it on again for the time being. If the test email is refused with `535 5.7.139`, ask your administrator to allow "Authenticated SMTP" for that mailbox, or use Resend.

## Resend

1. Create an account and [verify your domain](https://resend.com/domains) (a few DNS records).
2. Create an API key that may send email.
3. In Settings → Email choose **Resend**, paste the key, and enter a sender address on that domain. Without one, mail goes out from Resend's test address, which only reaches your own account's address.

## Messages land in spam

- Send from the address that signs in, or one on the same domain. A sender on another domain fails the recipient's checks.
- For your own domain, set up SPF, DKIM and DMARC as your mail provider describes.
