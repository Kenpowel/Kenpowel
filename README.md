# Pulse7 by Intelsity

**Seven agents. One growth loop.** Pulse7 is the social media module for Intelsity AI Office. It turns a campaign brief into approved short-form content, publishes it to connected accounts, answers the people who reply, turns buying intent into CRM leads and booked meetings, and feeds measured results back into the next research run.

| # | Agent | What it hands off |
|---|---|---|
| 01 | Research | Sourced brief: URLs, timestamps, excerpts, market, audience, hypotheses, confidence |
| 02 | Content Engine | Versioned package: hook options, script, EN + AR captions per channel, CTA, disclosures, claim and brand checks |
| 03 | Production | 1080×1920 H.264 MP4 (FFmpeg), thumbnail, storyboard, EN/AR subtitle files, provenance and rights |
| 04 | Distribution | One publication record per account: version, external post ID, URL, times, status, errors |
| 05 | Engagement | Conversation, intent, owner, approved reply, CRM lead event |
| 06 | Analytics | Metric snapshots with missing data flagged, campaign report, experiment proposal |
| 07 | Monetization | Deduplicated lead, opportunity, meeting, finance-gated payment link |

## Links

| What | Where |
|---|---|
| Website (marketing site) | https://claude.ai/artifact/5hqCsaPjifyUmRerwLC4mw · source `site/index.html` |
| Admin product (browser demo) | https://claude.ai/artifact/4aeZtjij9S3p5PhC6zsD2t · built from `src/web` |
| Local server | http://localhost:3456 after `npm run dev` |
| Admin sign-in | Layla Haddad · owner (operator: Omar Farouk) |

Inside the product: **Customer view** (a follower on a phone, driven by the real engine, plus the client results portal), **Publishing kit** (exact caption, title, hashtags and media per platform, with the Spokecast voiceover script) and **Your settings** (links, roles, workspace defaults, brand rules, accounts, services).

## Selling Pulse7: Stripe and intelsity.com/products

**Plans & Pricing** (admin, owner only) holds the plans shown on the website. Edit a plan, press **Save draft**, then **Save and publish**: Pulse7 creates or updates the Stripe product, price (a new price when the amount changes) and payment link, and the website shows the new prices. **Reset to defaults** loads the original plans as a draft. Every change is in the audit log. Purchases appear under *Customers who bought*, with monthly recurring revenue per currency.

How buying works:
1. A visitor presses a plan button on the website.
2. With a Pulse7 server (`PULSE7_SITE_API` set), the page calls `POST /api/public/checkout` and the visitor pays on Stripe Checkout. Without a server, the button opens that plan's Stripe payment link, baked into the page at build time.
3. Stripe sends `checkout.session.completed` to `/webhooks/stripe`. The signature is checked and each event is applied once. The subscription shows as active in the admin.
4. The visitor returns to `/products?checkout=success` and sees a thank-you note.

Server settings: `STRIPE_SECRET_KEY` (start with `sk_test_…`), `STRIPE_WEBHOOK_SECRET` (from the Stripe webhook you add for the four events listed in the admin), `PULSE7_PUBLIC_ORIGINS` (defaults to intelsity.com and www.intelsity.com). Without a key, a simulated Stripe runs so the demo still works end to end.

### Putting it on intelsity.com/products

```bash
npm run build:site -- --api https://YOUR-PULSE7-SERVER   # or leave out --api for a static page using payment links
```

This writes `dist/site/products/index.html` and `dist/site/products/media/` (intro reel). Upload the `products` folder to the intelsity.com web root so it is served at `https://intelsity.com/products`. Run it after each **Save and publish** if you use the static, payment-link mode, so the page carries the newest links. The page carries its own head and styles, so it can sit beside an existing site.



`node marketing/render/render.mjs` renders the Pulse7 promo with a synthesized Spokecast voiceover and soft music bed in four sizes: 9:16 (TikTok, Reels, Shorts), 1:1 (LinkedIn, X, feed), 2:3 (Pinterest), 16:9 (YouTube, LinkedIn). Output goes to `marketing/kit/`: MP4s, thumbnails, GIF previews, SRT subtitles, voiceover WAV, per-platform captions and `PUBLISH-KIT.md`. Video files are git-ignored; re-render them any time (about 4 minutes). The voice is flite, a free synthetic voice: swap in a brand voice before a paid launch.

The server renderer uses the same flite voice for campaign videos when FFmpeg includes it (`PULSE7_VOICE=slt|kal|awb|rms|none`).

## Quick start

Requires Node 22.13+ and FFmpeg (optional: without it the renderer falls back to SVG previews).

```bash
npm install
npm run dev          # builds, migrates, seeds, then starts web + worker + scheduler
# open http://localhost:3456, sign in as "Omar Farouk · operator", go to Demo, press Run demo
```

Other commands:

```bash
npm test             # 55 acceptance, platform, product and server tests (memory store, SQLite, HTTP, signed webhooks)
npm run typecheck
npm run e2e          # headless browser run against a running server: demo, replay, every page, phone widths
npm run build:static # single-file browser demo (dist/static/pulse7.html), the engine runs in-page
docker compose up    # same three processes in containers (copy .env.example to .env first)
```

## What the demo proves

Run Demo creates real records and runs every worker stage: research → script → rendered MP4 → approval → simulated publishing to Instagram, YouTube, TikTok, X, LinkedIn and Pinterest → a signed inbound webhook with a "DEMO" comment, an Arabic price question, a complaint and an opt-out → replies with the UTM campaign link → two deduplicated leads → meetings booked once → metrics with missing data flagged → an experiment queued for Research. **Replay side effects** re-runs publishing, re-delivers the same webhook and re-books the same meeting, and shows that none of them created a duplicate. **Chaos mode** makes Instagram time out once (reconciled, one post) and YouTube return 429 once (retried after Retry-After).

All demo activity is labeled and runs only on fixture accounts.

## Architecture

```
src/core/      isomorphic domain: agents, workflow, queue, store port, schemas, RBAC, fixtures, route table
src/server/    Node: SQLite store + migrations, HTTP API, webhooks, FFmpeg renderer, Claude adapter,
               Instagram + YouTube adapters, token encryption, worker and scheduler processes
src/web/       React dashboard; talks to the API, or runs the core in-page for the hosted demo
tests/         acceptance tests from the scope
```

- **Processes**: `web` (API, UI, webhooks), `worker` (claims jobs; scale with `PULSE7_QUEUES`), `scheduler` (turns due posts into publish jobs), `migrate`.
- **Transactional outbox**: every state change and its follow-up job are written in one transaction; jobs carry stable idempotency keys.
- **Retries**: provider 429s honor Retry-After; other retryable errors use bounded exponential backoff with jitter; exhausted jobs go to dead letters with operator replay. Ambiguous timeouts mark the post `unknown` and reconcile with the provider before any retry.
- **Approvals** are bound to a fingerprint of the exact content version, media package and account list. Any edit or rerender invalidates them.
- **Tenancy** is enforced in one repository layer on every read and write; other tenants' rows behave as not found. Roles: owner, operator, reviewer, community manager, analyst.
- **Model output** is validated against versioned zod schemas (`brief.v1`, `content.v1`, `intent.v1`, `reply.v1`) before any downstream agent sees it. Scraped sources, comments and transcripts are sanitized and fenced as untrusted data in prompts.
- **Secrets**: connector tokens are AES-256-GCM encrypted at rest; webhooks are HMAC-verified with delivery IDs recorded once; logs redact credentials, emails and phone numbers.
- **Money** is stored in minor units with currency and never summed across currencies. Engagement, qualified leads, meetings, pipeline and collected revenue are reported separately.
- **Time**: stored in UTC, shown in Asia/Dubai.

### Platform formatting

Each destination gets text built for its rules (`src/core/formatting.ts`): X 280 characters with links counted as 23 and no bilingual body, Pinterest 100-character title and 500-character description with the link as a separate field, LinkedIn 3,000 characters and five hashtags, TikTok 2,200. A format check per destination runs at content time and blocks approval if any post would not fit.

### Integration ports

Language model (Claude via `@anthropic-ai/sdk`, structured outputs, server-side refusal fallback; fixture when no key), text-to-speech, renderer (FFmpeg local or remote service), object storage (local filesystem; swap for S3), research source feed, social adapters, calendar, billing, CRM. Each is an interface in `src/core/providers/ports.ts`.

### Reusing Intelsity services

The repository was empty, so Pulse7 ships standalone with clear seams: replace the dev sign-in in `src/server/web.ts` with Intelsity SSO (`ctxForUser` resolves a user into a tenant context), point `CalendarPort`, `CrmPort` and `BillingPort` at Intelsity's services, and forward audit events from the `audit_events` table.

### Database choice

The scope suggested PostgreSQL + Redis "if needed". This build uses SQLite (WAL) for both data and the durable job queue so it runs with zero setup and the three processes share one file. The store is behind the `Store` interface with the same unique constraints enforced in memory and in SQL (`migrations/schema.sql`), so a Postgres implementation is a contained change. Do that before running many workers or multiple web nodes.

## Live capability status

| Capability | Status |
|---|---|
| Full pipeline, inbox, CRM, booking, analytics on fixture accounts | **Verified** (tests + browser e2e) |
| FFmpeg MP4 render, thumbnail, SRT | **Verified locally** (1080×1920, H.264/AAC, 22 s) |
| Claude adapter | Implemented, typechecks against SDK 1.14; **not exercised** (no API key in this environment). Set `ANTHROPIC_API_KEY` to enable. |
| Instagram: Reels publish, comment/private replies, DMs in window, insights, webhooks with `X-Hub-Signature-256` | Implemented, **not verified live**: needs a professional account, Meta app with app review, OAuth tokens and a public HTTPS media URL |
| YouTube: resumable Shorts upload, comment replies, statistics, retention | Implemented, **not verified live**: needs Google OAuth and a YouTube API audit (unaudited uploads stay private) |
| TikTok: Content Posting API (creator info, FILE_UPLOAD, status polling), video stats | Implemented, **not verified live**: needs a TikTok developer app with `video.publish`; unaudited apps post privately (SELF_ONLY). No comment API for standard apps, so comments go to a person |
| X (Twitter): chunked video upload, posts, replies, inbound DMs, public metrics | Implemented, **not verified live**: needs an X API plan with write access and OAuth 2.0 user tokens; mention webhooks need an eligible tier (otherwise poll) |
| LinkedIn: Videos API upload, Posts API as the organization, comment replies, share statistics | Implemented, **not verified live**: needs Community Management API approval and the Page's organization URN (`config.organizationUrn`) |
| Pinterest: video media upload, Pin with UTM link, Pin analytics | Implemented, **not verified live**: needs a business account, API v5 Standard access and a board (`config.boardId`). No comment API, so engagement is a manual handoff |
| Adapter request flows (all four new platforms) | **Tested against mocked provider responses** in `tests/platforms.test.ts` (endpoint order, payloads, 429/401/timeout handling), not against the real APIs |
| Facebook, Telegram, WhatsApp | Planned: in the capability matrix, actions hidden, manual handoff |
| Docker image | Compose file validates; image **not built** here (no Docker daemon) |

The capability matrix in **Integrations** shows publishing, formats, comments, DMs, analytics, retention, scheduling, authorization, quota and sandbox per platform.

### Going live safely

1. Re-check endpoints, scopes, metric names and quotas in Meta's and Google's current docs.
2. Add an OAuth connect flow per platform (Meta, Google, TikTok, X, LinkedIn, Pinterest) that stores tokens with `encryptSecret` (the adapters already read encrypted tokens).
3. Set `PULSE7_PUBLIC_URL` to an https origin (or use S3) so Instagram can fetch media.
4. Run a controlled test on a sandbox account, then set `PULSE7_ALLOW_LIVE=1` and switch one account from dry run to live.
5. Keep new workspaces in Assisted mode; enable Automated only after duplicate, disconnect and pause tests pass on your accounts.

No live account was published to during development.
