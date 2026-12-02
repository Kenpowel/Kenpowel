# WEBZ outreach compliance

WEBZ sends unsolicited B2B messages. That is legal in many places only under conditions. Ignoring them gets domains blacklisted and payment accounts closed, which ends the recurring revenue. The guardrails below are built into the code (`src/sell/compliance.js`) and are on by default.

| Rule | How WEBZ enforces it |
|---|---|
| Business contacts only | Only role addresses published on the business's own site or listing are used. No scraping of personal profiles. |
| Honest identification | Every message names the sender, company and postal address, and says how the business was found. |
| One-click opt-out, honoured permanently | Signed unsubscribe link plus the `List-Unsubscribe` header. Opting out suppresses the email, domain and phone forever and removes the preview. |
| Low volume | Daily cap, one first touch per business, max one follow-up, 30-day per-domain cooldown. |
| Country allow-list | `WEBZ_ALLOWED_COUNTRIES`. Start with `AE`, then add markets after legal review (GDPR/PECR in EU/UK and CASL in Canada are stricter). |
| Contact forms | Off by default. When on: respects `robots.txt`, **never solves or bypasses CAPTCHAs**, refuses forms with required fields it cannot fill truthfully, one submission per business. |
| No impersonation | Previews are `noindex`, show a "not affiliated with or endorsed by" banner, and only use facts from the public listing. |
| Human override | Approval queue (`WEBZ_REQUIRE_APPROVAL=true`), per-business suppress button, global pause. |
| Payments | Only the business's authorised representative can check out (checkbox + Stripe billing details). |

Before going live in a new country, check its rules on unsolicited commercial email and on the use of business information. For the UAE, check the TDRA rules on unsolicited messages. Make sure your sending domain has SPF, DKIM and DMARC set up.
