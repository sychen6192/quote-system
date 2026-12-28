# 寄信設定

[English](email.md)

報價單可以用自己的信箱或郵件伺服器（SMTP）寄出，也可以透過 [Resend](https://resend.com)。到「設定 → 電子郵件」填好並儲存，再按「寄出測試信」。寄不出去時，畫面會說明原因，並附上伺服器的回應。

密碼（或 API 金鑰）會以 `.env` 裡的 `AUTH_SECRET` 加密後儲存，存好就不會再顯示。信箱密碼只會送給當初填寫的那台郵件伺服器；換了伺服器，就要重新輸入密碼。如果 `AUTH_SECRET` 是空的，請先設定（`openssl rand -hex 32`）並重新啟動：`docker compose up -d`。

## Gmail 與 Google Workspace

1. 先為 Google 帳號開啟兩步驟驗證。
2. [建立應用程式密碼](https://myaccount.google.com/apppasswords)，把 16 碼複製下來。這裡不能用平常的登入密碼。如果頁面說無法使用應用程式密碼，代表 Workspace 管理員關閉了這項功能。
3. 在「設定 → 電子郵件」選「信箱（SMTP）」，按「使用 Gmail 設定」，帳號填你的信箱，密碼填剛才的應用程式密碼。

## 其他信箱與郵件伺服器

請向信箱服務商查詢 SMTP 設定。通常是：

| 加密方式 | 連接埠 |
|---|---|
| STARTTLS | 587 |
| SSL／TLS | 465 |

選「不加密」時，密碼和報價單內容都會以明文傳送，只適合用在自家網路裡的郵件伺服器。伺服器不需要登入的話，帳號留空即可。

郵件伺服器的憑證必須有效。如果憑證是自家憑證機構簽發的，請把根憑證掛載進容器，並在 `docker-compose.override.yml` 把 `NODE_EXTRA_CA_CERTS` 設成它的路徑。

### Microsoft 365

微軟正在[停用以密碼登入的 SMTP](https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835)：2026 年 12 月底起預設關閉，目前管理員仍可重新開啟。如果測試信被拒絕並顯示 `535 5.7.139`，請管理員為該信箱允許「已驗證的 SMTP」，或改用 Resend。

## Resend

1. 建立帳號並[驗證網域](https://resend.com/domains)（需要新增幾筆 DNS 紀錄）。
2. 建立可寄信的 API 金鑰。
3. 在「設定 → 電子郵件」選「Resend」，貼上金鑰，寄件者信箱填該網域的地址。沒填的話會用 Resend 的測試地址寄出，只有你自己註冊的信箱收得到。

## 信被當成垃圾郵件

- 寄件者信箱請用登入的那個帳號，或同一個網域的地址。用別的網域當寄件者，通不過收件方的檢查。
- 使用自己的網域時，請依郵件服務商的說明設定 SPF、DKIM 與 DMARC。
