# Automatic messaging: providers, setup and what to check first

By default every business uses **click-to-send**: staff tap once per message and it goes from their
own WhatsApp. That's free and needs no approval. This page is for **automatic** sending, where the
server sends reminders by itself.

Choose the provider with `MESSAGE_PROVIDER` in your environment variables. Credentials go **only**
in environment variables, never in the code. Then switch a business to **Automatic** under
Settings › Messages.

| `MESSAGE_PROVIDER` | What it does |
|---|---|
| `console` (default) | Test mode: prints messages to the server log. Customers receive nothing. |
| `whatsapp_cloud` | Meta's **WhatsApp Cloud API**, using your **pre-approved templates**. |
| `twilio_sms` | SMS through **Twilio**, using your editable message text. |

Adding another provider (for example a local Pakistani SMS company) takes one new file in
`src/lib/messaging/providers/` implementing `send({ to, body, templateKey, values })`, plus one line
in `getProvider()`.

---

## WhatsApp Cloud API (Meta)

### How it works

WhatsApp only lets a business **start** a conversation (which a reminder does) with a **message
template that Meta has approved**. Free text is refused unless the customer has written to you in
the last 24 hours. So in automatic WhatsApp mode, the app sends **your approved templates** and
fills in their `{{1}}`, `{{2}}`… placeholders. The editable texts in Settings are still used for
click-to-send.

### Setup

1. Create a Meta Business account and a WhatsApp Business Account, and add a phone number. The
   number can't be in use on the normal WhatsApp app at the same time. Complete business
   verification.
2. Create **three message templates** in the **Utility** category (appointment updates are utility
   messages). Here's a suggested text for each. The placeholders must follow this order, or set
   `WHATSAPP_TEMPLATE_PARAMS` to match yours:

   | Template (example name) | Suggested body |
   |---|---|
   | `booking_confirmation` | Hi {{1}}, your booking for {{2}} with {{3}} on {{4}} at {{5}} at {{6}} is set. To confirm, cancel or reschedule: {{7}} |
   | `appointment_reminder_early` | Reminder: Hi {{1}}, you have {{2}} with {{3}} on {{4}} at {{5}} at {{6}}. Please confirm or cancel: {{7}} |
   | `appointment_reminder_soon` | Hi {{1}}, see you soon! {{2}} with {{3}}, {{4}} at {{5}}, {{6}}. Can't make it? {{7}} |

   The default order is `customer_name, service, staff, date, time, business_name, link`.
3. Wait until all three templates are **Approved**.
4. Create a **System User** with a permanent access token that has WhatsApp messaging permission.
5. Set these environment variables:

   ```
   MESSAGE_PROVIDER="whatsapp_cloud"
   WHATSAPP_TOKEN="..."                     # secret
   WHATSAPP_PHONE_NUMBER_ID="..."
   WHATSAPP_API_VERSION="v27.0"             # check Meta's Graph API changelog for the current version
   WHATSAPP_TEMPLATE_LANGUAGE="en"
   WHATSAPP_TEMPLATE_BOOKING_RECEIVED="booking_confirmation"
   WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE="appointment_reminder_early"
   WHATSAPP_TEMPLATE_REMINDER_SOON="appointment_reminder_soon"
   ```

6. **STOP replies (opt-outs):** in your Meta app, add the webhook URL
   `https://your-app.com/api/webhooks/whatsapp`, subscribe to **messages**, and set:

   ```
   WHATSAPP_VERIFY_TOKEN="any-long-random-text"   # you type the same text into Meta's dashboard
   WHATSAPP_APP_SECRET="..."                       # App settings › Basic › App secret
   ```

   When a customer replies **STOP** (or "band karo", "بند"), their number is opted out of all
   messages. Notifications without Meta's valid signature are refused.

### Check before you rely on it

- [ ] **Price per message for Pakistan.** Meta now charges per delivered template message, not per
  conversation. Reports disagree on the current Pakistan utility rate: one rate table shows
  **$0.0062** from 1 January 2026, and a September 2026 news report says **$0.015** from October
  2026. Check the Pakistan row on [Meta's pricing page][meta-pricing] yourself before quoting
  clients.
- [ ] **Free messages.** Utility templates sent while the customer service window is open were
  free, but providers report they're **charged again from 1 October 2026**. One report mentions
  1,000 free service messages per number per month. Confirm on Meta's page.
- [ ] **Volume discounts.** Meta offers lower utility rates at higher volume. Check the tiers.
- [ ] **Template approval.** Approval can be refused, or the template moved to the Marketing category
  (which is more expensive), if the text looks promotional. Keep reminders strictly about the
  appointment.
- [ ] **Business verification and limits.** New numbers start with a daily limit on how many
  different customers they can message. Check yours in WhatsApp Manager.
- [ ] **Using a provider instead of Meta directly.** Companies like Twilio, 360dialog or WATI add
  their own monthly or per-message fees on top of Meta's.

---

## SMS (Twilio)

```
MESSAGE_PROVIDER="twilio_sms"
TWILIO_ACCOUNT_SID="AC..."
TWILIO_AUTH_TOKEN="..."      # secret
TWILIO_FROM="+1..."          # a Twilio number, or an approved alphanumeric sender ID
```

SMS uses the editable message text from Settings › Messages.

### Check before you rely on it

- [ ] **Price.** International providers are usually much more expensive for Pakistani numbers than
  local SMS companies. Compare per-SMS rates.
- [ ] **Sender ID (your business name instead of a number).** Vendor guides say Pakistan's PTA
  oversees business SMS, and branded sender IDs are registered through your SMS provider with the
  mobile networks (Jazz, Zong, Telenor, Ufone). They also say approval takes about **3–5 business
  days** and needs business documents. They disagree on whether pre-registration is always
  required, so confirm with your provider and [PTA][pta].
- [ ] **Networks may replace your sender name** with a number (reported for Ufone and Telenor), and
  customers usually **can't reply** to a named sender. That means STOP replies don't reach you, so
  make sure messages tell customers how to opt out (the link page has "Stop messages").
- [ ] **Do-Not-Call rules.** PTA runs a Do-Not-Call registry. Appointment reminders to your own
  customers are transactional, but ask your provider what applies.
- [ ] **Local providers.** Pakistani SMS companies are often cheaper. Adding one is a small new
  provider file (see the top of this page).

---

Sources (checked November 2026; prices change, so always confirm):
[Meta – WhatsApp pricing][meta-pricing] ·
[Meta – sending messages and the 24-hour window](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) ·
[Meta – templates overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview) ·
[ManyChat – WhatsApp rates from Jan 2026](https://help.manychat.com/hc/en-us/articles/14281380243740) ·
[ProPakistani – Pakistan WhatsApp pricing (Sep 2026)](https://propakistani.pk/2026/09/15/meta-charges-pakistan-11x-more-than-india-for-whatsapp-business-messages/) ·
[WATI – utility messages billable from Oct 2026](https://support.wati.io/articles/introducing-message-based-pricing-0MqqSan4Cx) ·
[Telerivet – Pakistan SMS compliance](https://www.telerivet.com/blog/pakistan-sms-compliance-pta) ·
[sent.dm – Pakistan SMS guide](https://sent.dm/en/resources/tools/pakistan-sms-guide) ·
[Clickatell – Pakistan SMS rules](https://clickatell.com/sms-country-regulations/pakistan) ·
[Twilio – Pakistan SMS guidelines](https://www.twilio.com/en-us/guidelines/pk/sms)

[meta-pricing]: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
[pta]: https://www.pta.gov.pk
