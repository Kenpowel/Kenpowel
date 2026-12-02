# WEBZ roadmap

## Built (v0.1, this repository)
- FIND: Places discovery, dedupe, website audit, email/contact-form discovery, scoring
- BUILD: AI and template site generation, redesign extraction, static QA, optional browser QA
- SELL: email and contact-form channels, compliance gate, approval queue, follow-up, opt-out
- PAY: Stripe Checkout (setup + subscription + add-ons), signed webhooks, dunning, cancellation
- CLOUD: local/VPS and Cloudflare Pages adapters, custom domains, on-demand TLS gate, self-healing monitor
- Customer portal: AI edits by text or voice, preview, publish, rollback, billing portal, domains
- WEBZ Command: 20 dashboards, drill-downs, profit calculator, autopilot pause/resume/run
- Partner sign-up and commission attribution

## Next
1. Inbound reply handling (IMAP/webhook): classify replies, mark `replied`, auto-answer FAQs
2. Multi-page sites for PRO/SHOP (Astro export), bookings, multilingual (Arabic RTL)
3. AI image generation via ComfyUI on RunPod, with per-image cost tracking
4. Domain registration through a registrar API, only with explicit customer approval and a budget cap
5. PostgreSQL + Redis job queue for horizontal scale; per-tenant row-level security
6. WhatsApp Business API channel (opt-in contacts only)
7. Partner payouts via Stripe Connect
8. Integrations: AIXO™, SpokeCast, Intelsity LeadGen

## Before commercial launch
- Trademark search for "WEBZ" in target classes (9, 35, 42) and domain availability
- Terms of service, privacy policy, DPA, refund policy
- Legal review of outreach in each target country (see COMPLIANCE.md)
- Load test, penetration test, backup restore drill
