# Open-source components for WEBZ

**About "renaming" repositories.** WEBZ is its own product, written from scratch in this repository. That is what you brand and sell. The projects below are building blocks you run alongside it or learn from. You may use them under their licences, but you may not remove their copyright notices or present their code as your own. Several of them (AGPL, Sustainable Use, GPL) also restrict how you can offer them as a hosted service. Licences are listed as last known; **check each one before you ship**.

✅ = used by WEBZ today · ◻ = optional or recommended next · ✖ = not recommended (licence or overlap)

## A. Discovery, generation and sales (20)

| # | Repository | Licence | Role in WEBZ | Status |
|---|---|---|---|---|
| 1 | [microsoft/playwright](https://github.com/microsoft/playwright) | Apache-2.0 | Browser QA of generated sites, contact-form automation | ✅ |
| 2 | [anthropics/anthropic-sdk-typescript](https://github.com/anthropics/anthropic-sdk-typescript) | MIT | AI copy, redesigns, customer edits | ✅ |
| 3 | [nodemailer/nodemailer](https://github.com/nodemailer/nodemailer) | MIT-0 | Outreach and onboarding email | ✅ |
| 4 | [colinhacks/zod](https://github.com/colinhacks/zod) | MIT | Structured AI output validation | ✅ |
| 5 | [unclecode/crawl4ai](https://github.com/unclecode/crawl4ai) | Apache-2.0 | Deeper crawling of existing sites for redesigns | ◻ |
| 6 | [scrapy/scrapy](https://github.com/scrapy/scrapy) | BSD-3 | Bulk crawling of business directories that allow it | ◻ |
| 7 | [projectdiscovery/httpx](https://github.com/projectdiscovery/httpx) | MIT | Fast bulk website liveness checks | ◻ |
| 8 | [GoogleChrome/lighthouse](https://github.com/GoogleChrome/lighthouse) | Apache-2.0 | Performance/SEO scores for the "your site is outdated" pitch | ◻ |
| 9 | [enthec/webappanalyzer](https://github.com/enthec/webappanalyzer) | GPL-3.0 | Tech-stack detection (old CMS, jQuery) | ◻ |
| 10 | [abi/screenshot-to-code](https://github.com/abi/screenshot-to-code) | MIT | Screenshot-driven redesigns | ◻ |
| 11 | [withastro/astro](https://github.com/withastro/astro) | MIT | Multi-page static sites for PRO/SHOP | ◻ |
| 12 | [vercel/next.js](https://github.com/vercel/next.js) | MIT | Rebuild of the admin/portal UI if needed | ◻ |
| 13 | [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss) | MIT | Larger theme library | ◻ |
| 14 | [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | MIT | Dashboard components | ◻ |
| 15 | [twentyhq/twenty](https://github.com/twentyhq/twenty) | AGPL-3.0 | External CRM (run it unmodified, sync over its API) | ◻ |
| 16 | [n8n-io/n8n](https://github.com/n8n-io/n8n) | Sustainable Use | Internal workflows only. Cannot be resold as part of WEBZ | ✖ for resale |
| 17 | [knadh/listmonk](https://github.com/knadh/listmonk) | AGPL-3.0 | Newsletters to existing customers | ◻ |
| 18 | [postalserver/postal](https://github.com/postalserver/postal) | MIT | Self-hosted sending server (a paid SMTP relay is safer for reputation) | ◻ |
| 19 | [chatwoot/chatwoot](https://github.com/chatwoot/chatwoot) | MIT (core) | WhatsApp/website chat inbox for WEBZ AI plan | ◻ |
| 20 | [umami-software/umami](https://github.com/umami-software/umami) | MIT | Privacy-friendly visitor analytics for customer sites | ◻ |

## B. Hosting, provisioning, billing and AI infrastructure (18)

| # | Repository | Licence | Role in WEBZ | Status |
|---|---|---|---|---|
| 21 | [caddyserver/caddy](https://github.com/caddyserver/caddy) | Apache-2.0 | HTTPS, wildcard subdomains, on-demand TLS for custom domains | ✅ `deploy/Caddyfile` |
| 22 | [stripe/stripe-node](https://github.com/stripe/stripe-node) | MIT | WEBZ calls the Stripe REST API directly; switch to the SDK if preferred | ◻ |
| 23 | [coollabsio/coolify](https://github.com/coollabsio/coolify) | Apache-2.0 | Deploy WEBZ itself from git onto Contabo/Hetzner | ◻ pick one of 23-25 |
| 24 | [Dokploy/dokploy](https://github.com/Dokploy/dokploy) | Apache-2.0 + terms | Alternative to Coolify | ◻ |
| 25 | [caprover/caprover](https://github.com/caprover/caprover) | Apache-2.0 | Alternative to Coolify | ◻ |
| 26 | [traefik/traefik](https://github.com/traefik/traefik) | MIT | Alternative to Caddy (Coolify/Dokploy bundle it) | ◻ |
| 27 | [certbot/certbot](https://github.com/certbot/certbot) | Apache-2.0 | Not needed, Caddy issues certificates itself | ✖ overlap |
| 28 | [cloudpanel-io](https://github.com/cloudpanel-io) | Proprietary free | PHP hosting panel, not needed for static sites | ✖ |
| 29 | [hestiacp/hestiacp](https://github.com/hestiacp/hestiacp) | GPL-3.0 | Business email hosting add-on (AED 25/user) | ◻ |
| 30 | [FOSSBilling/FOSSBilling](https://github.com/FOSSBilling/FOSSBilling) | Apache-2.0 | Not needed, WEBZ PAY + Stripe covers billing | ✖ overlap |
| 31 | [Paymenter/Paymenter](https://github.com/Paymenter/Paymenter) | MIT | Not needed, same reason | ✖ overlap |
| 32 | [opentofu/opentofu](https://github.com/opentofu/opentofu) | MPL-2.0 | Create VPS/DNS for new regions as code (Hetzner, OVH providers) | ◻ |
| 33 | [ansible/ansible](https://github.com/ansible/ansible) | GPL-3.0 | Configure new hosting nodes | ◻ |
| 34 | [louislam/uptime-kuma](https://github.com/louislam/uptime-kuma) | MIT | External status page (WEBZ also self-monitors) | ◻ |
| 35 | [restic/restic](https://github.com/restic/restic) | BSD-2 | Encrypted off-site backups of `data/` (`npm run cli backup` + restic) | ✅ recommended |
| 36 | [ollama/ollama](https://github.com/ollama/ollama) | MIT | Optional local model for cheap bulk drafts | ◻ |
| 37 | [comfyanonymous/ComfyUI](https://github.com/comfyanonymous/ComfyUI) | GPL-3.0 | AI hero images on RunPod/Vast.ai GPUs | ◻ |
| 38 | [vllm-project/vllm](https://github.com/vllm-project/vllm) | Apache-2.0 | Self-hosted model serving at very large scale | ◻ later |

## Recommended stack (choose one per row)

| Need | Choice |
|---|---|
| App deploy | Docker Compose on the existing Contabo VPS, later Coolify |
| TLS / routing | Caddy |
| Customer site hosting | VPS + Caddy (cheapest), Cloudflare in front |
| Billing | Stripe (built in) |
| CRM | Built-in pipeline; Twenty later via API |
| Backups | `webz backup` + Restic to object storage |
| AI | Claude API; GPU (RunPod) only for image generation |
