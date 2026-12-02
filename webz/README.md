# WEBZ™ by Intelsity

**Discover. Design. Deliver. Automatically.**

WEBZ is an autonomous AI website factory. It finds local businesses that have no website (or a broken/outdated one), builds them a personalised website, sends them a preview link, takes payment online, publishes the site with hosting + SSL, and then keeps billing monthly. No salesperson is needed.

| Product | What it does | Code |
|---|---|---|
| **WEBZ FIND** | Google Places discovery, dedupe, website audit (none / broken / outdated / modern), email + contact-form discovery, lead scoring | `src/find/` |
| **WEBZ BUILD** | Industry-aware site generation (Claude, or templates if no AI key), redesigns that keep the business's real content and brand colour, automated QA | `src/build/` |
| **WEBZ SELL** | Personalised outreach by email or the business's own contact form, approval queue, one follow-up, opt-out, caps | `src/sell/` |
| **WEBZ PAY** | Stripe Checkout: one-time setup fee + monthly subscription in one payment, webhooks, dunning, cancellation | `src/pay/`, `src/orchestrator/lifecycle.js` |
| **WEBZ CLOUD / DNS** | Static hosting adapters (VPS + Caddy, Cloudflare Pages), custom domains, on-demand SSL, uptime self-healing | `src/cloud/`, `deploy/` |
| **WEBZ AI** | Customers change their site in plain words (text or voice): preview → publish → rollback | `src/orchestrator/lifecycle.js` |
| **WEBZ PARTNER** | Partner sign-up, referral codes, commission tracking | `src/server/` |
| **WEBZ COMMAND** | Super Admin console with 20 dashboards, mobile bottom nav, drill-downs, profit calculator, autopilot kill switch | `src/server/views/admin.js` |

## The automated loop

```
 every 30 min (autopilot)
 ┌───────────────────────────────────────────────────────────────────────────────┐
 │ FIND  Google Places → dedupe → audit website → find email/contact form → score │
 │ BUILD AI site spec → render static HTML → QA gate → private preview /p/<slug>  │
 │ SELL  compliance gate → email or contact form → (approval queue) → follow-up   │
 │ CLOUD uptime check → auto-redeploy                                             │
 └───────────────────────────────────────────────────────────────────────────────┘
 customer opens preview → /claim/<slug> → asks AI for changes → picks plan → Stripe
 Stripe webhook → customer record → publish site → onboarding email + portal link
 monthly: invoice.paid → stays live · payment_failed → dunning email · cancelled → site suspended
```

## Quick start (no API keys needed)

```bash
cd webz
npm install
npm run seed            # creates 4 demo businesses, builds their sites, queues outreach (dry-run)
npm run cli approve-all # "sends" the queued messages (dry-run: nothing leaves the server)
npm run cli simulate-payment al-noor-dental-care-dubai   # test-only: fake a Stripe payment → site goes live
WEBZ_ADMIN_TOKEN=secret npm start
# open http://localhost:8080/                     marketing site
#      http://localhost:8080/p/saffron-grill-house-dubai   a preview
#      http://localhost:8080/admin?token=secret   WEBZ Command
npm test                # 11 tests, no network
```

## Go live

1. Copy `.env.example` to `.env` and fill it in: `GOOGLE_PLACES_API_KEY`, `ANTHROPIC_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, SMTP, `WEBZ_ADMIN_TOKEN`, `WEBZ_SECRET`.
2. Point DNS: `webz.yourdomain` → the VPS, and a wildcard `*.sites.webz.yourdomain` → the VPS.
3. `docker compose up -d --build` (or deploy the same compose file with Coolify / Dokploy).
4. In Stripe, add a webhook to `https://webz.yourdomain/api/stripe/webhook` for `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.deleted`.
5. Run for a week with `WEBZ_OUTREACH_MODE=dry-run` and read the messages in **Approvals**.
6. Switch to `WEBZ_OUTREACH_MODE=live`. Keep `WEBZ_REQUIRE_APPROVAL=true` and approve in bulk each day, or set it to `false` for fully hands-off sending within the daily cap.

### How much runs by itself

With `WEBZ_REQUIRE_APPROVAL=false` and live mode, the whole loop needs no people: discovery, building, sending, follow-up, checkout, go-live, onboarding, renewals, dunning, suspension, uptime recovery and AI edits all run on their own. What still needs a person:

- Pressing **Pause** if something looks wrong.
- Support requests the AI cannot handle (logged in **Support**).
- Domain purchases. WEBZ connects domains the customer already owns. It never buys domains or servers without your approval.

## Configuration highlights

| Variable | Default | Meaning |
|---|---|---|
| `WEBZ_OUTREACH_MODE` | `dry-run` | `live` actually sends email/forms |
| `WEBZ_REQUIRE_APPROVAL` | `true` | first-touch messages wait in the Approvals dashboard |
| `WEBZ_OUTREACH_DAILY_CAP` | `50` | hard ceiling on messages per day |
| `WEBZ_CONTACT_FORMS_ENABLED` | `false` | allow submitting businesses' own website contact forms |
| `WEBZ_ALLOWED_COUNTRIES` | `AE` | only contact businesses in these countries |
| `WEBZ_AI_BUDGET_USD` | `100` | monthly AI spend cap; falls back to templates when reached |
| `WEBZ_HOSTING_ADAPTER` | `local` | `local` (VPS + Caddy) or `cloudflare-pages` |

## Architecture notes

- **Node.js 22, almost no dependencies** (`@anthropic-ai/sdk`, `nodemailer`, `zod`; Playwright optional). The database is Node's built-in SQLite. The schema in `src/db.js` is plain SQL and moves to PostgreSQL without changes.
- **Customer sites are static single-file HTML** (about 15 KB, no external JS). They are cheap to host on a CPU VPS or a CDN. GPUs are only needed for optional AI image generation (RunPod / Vast.ai), never for hosting.
- **AI** uses Claude with structured outputs (zod schema) and server-side refusal fallback. Every call is costed into the `costs` table, and the monthly budget is enforced. If AI is unavailable, the factory switches to deterministic industry templates so it never stops.
- **Previews are `noindex`**, carry a clear "not affiliated with or endorsed by" banner, and are deleted on opt-out.

See [`docs/REPOS.md`](docs/REPOS.md) for the open-source components, [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) for outreach rules, [`docs/ROADMAP.md`](docs/ROADMAP.md) for what is next, and [`docs/partnership-letter.md`](docs/partnership-letter.md) for the hosting-partner proposal.
