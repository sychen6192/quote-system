# Customer links

[繁體中文](customer-links.zh-TW.md)

Every quote can have a page of its own where the customer reads it, downloads the PDF, signs to accept it or declines, without an account. The answer shows up on the quote at once.

## Sending one

On a quote, press **Customer link** (on phones it is in the ⋯ menu), then **Create link** and pass the address on by chat or text message. A draft becomes "Sent". So does a quote that you took back to "Draft" or that the customer declined, as soon as you copy or share its link again.

When you email a quote, the message gets a **Review and sign online** button. Clear the checkbox in the send window to leave it out.

The link always shows the current version of the quote. If you edit it while the customer has the page open, they are asked to look at the new version before they can answer. While a quote is back in "Draft", its page only says that it is being updated. If the quote has expired, the window tells you before you send the link.

## What the customer does

- **Accept:** type their name and sign with a finger or the mouse (the signature is optional). The quote becomes "Accepted", and name, signature and time appear in the customer's signature box on the page and in the PDF.
- **Decline**, with or without a reason. The quote becomes "Rejected".

After the valid-until date the page says that the quote has expired and shows how to reach you.

You can also hand over your own phone or tablet: open the link and let the customer sign there. The activity log then notes that it was signed in person.

## What you see

- On the quote: the signature or the reason, when and from which IP address, and when the customer last opened the page. The quote list marks sent quotes the customer has opened. Your own visits while signed in do not count.
- By email, if [sending email](email.md) is set up: the person who made the link gets a message with the signed PDF attached. With the shared password it goes to the reply-to address, else to the company email.

An accepted quote is locked: it can be neither edited nor deleted, so it keeps saying what the customer agreed to. To change it, duplicate it as a new quote, or put it back to "Draft" (Edit offers both). A signed quote asks first, because a new status voids the signature.

Changing the status by hand, or emailing a declined quote again, sets the customer's answer aside; they can then answer again.

## What it needs

- **Sign-in must be on.** Without it, anyone with a link could open every other quote too, so the app makes no links.
- **`AUTH_SECRET` must be set** (the installer does that). It signs the links; changing it breaks all links sent so far.
- **An address your customer can open.** Links start with the address you use yourself. If that is one of your own network (`192.168.…`, `quote.local`), enter the public one under **Settings → Quotes → Public address**, or as `APP_URL` in `.env`. The [HTTPS guide](https.md) shows how to get one; Tailscale only reaches your own devices, so customers need a domain or a Cloudflare Tunnel.

## Behind another login

With Cloudflare Access, basic auth or a similar login in front of the app, customers would be stopped there. Let these paths through (in Cloudflare Access: an application with a **Bypass** policy):

- `/en/q/*`
- `/zh-TW/q/*`
- `/api/q/*`
- `/_next/static/*`
- `/api/branding/logo`

They hold nothing without the secret part of a link: every address is random and signed, cannot be guessed, and stops working when you press **Turn off link**.

## What is stored about the customer

With an answer: the name and signature or the reason, the time, the IP address and which browser was used. The customer is told so before they answer. Of visits, only how many there were and when the last one was. Turning the link off keeps the answer; deleting the quote deletes all of it, except the signed PDF in your mailbox.

You are the one who collects these data. If a privacy law applies to you (the GDPR, Taiwan's Personal Data Protection Act), mention them in your privacy notice.

## Is it binding?

The app records who accepted which version of the quote, when, and from which IP address, and keeps the signed PDF in the notification email. Rely on the address only when customers reach the app through a reverse proxy, such as the bundled Caddy: whoever connects to the app's own port can make one up. It is not a certified digital signature. For contracts where that matters, ask a lawyer.
