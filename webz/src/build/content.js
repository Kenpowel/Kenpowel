// WEBZ BUILD - produces the site "spec" (copy + structure) for a business.
// Uses Claude when configured; otherwise a deterministic industry template so the factory never stalls.
import { z } from 'zod';
import { INDUSTRIES } from './industries.js';
import { aiAvailable, generateStructured } from '../lib/ai.js';
import { log } from '../lib/util.js';

export const SiteSpec = z.object({
  businessName: z.string(),
  headline: z.string(),
  subheadline: z.string(),
  about: z.string(),
  services: z.array(z.object({ title: z.string(), description: z.string() })),
  highlights: z.array(z.string()),
  testimonialsNote: z.string(),
  faq: z.array(z.object({ q: z.string(), a: z.string() })),
  cta: z.string(),
  seoTitle: z.string(),
  seoDescription: z.string(),
  palette: z.object({ primary: z.string(), surface: z.string(), ink: z.string() }),
});

const SYSTEM = `You are the senior copywriter and web designer inside WEBZ, an AI website studio.
You write concise, specific, trustworthy website copy for small and medium businesses.
Rules:
- Never invent facts you were not given: no fake awards, years in business, prices, staff names, certifications or reviews.
- Where a fact is unknown, write copy that stays true without it.
- Use the business's city/area naturally for local SEO.
- British English. Plain, confident tone. No exclamation marks in headlines.
- Palette values must be 6-digit hex colours with strong text contrast (ink on surface >= 7:1).`;

export function templateSpec(b, existing = null) {
  const ind = INDUSTRIES[b.industry] || INDUSTRIES.general;
  const city = b.city || 'your area';
  const name = b.name;
  return {
    businessName: name,
    headline: existing?.title && existing.title.length < 70 ? existing.title : `${ind.label} in ${city}, done properly`,
    subheadline: `${name} serves customers across ${city} with dependable, professional ${ind.label.toLowerCase()} services.`,
    about: existing?.description || `${name} is a ${ind.label.toLowerCase()} based in ${city}. We focus on clear communication, fair service and results our customers come back for.${b.rating ? ` Customers rate us ${b.rating.toFixed(1)} out of 5 on Google.` : ''}`,
    services: ind.services.map(t => ({ title: t, description: `Professional ${t.toLowerCase()} delivered by an experienced local team.` })),
    highlights: ['Experienced local team', 'Clear, upfront communication', 'Convenient location', b.rating >= 4 ? `Rated ${b.rating.toFixed(1)}★ by ${b.reviews} customers` : 'Customer-first service'],
    testimonialsNote: b.reviews ? `Read our ${b.reviews} reviews on Google.` : 'Ask us for references.',
    faq: [
      { q: 'How do I book?', a: `Call or WhatsApp us, or send an enquiry using the form below and we will reply promptly.` },
      { q: 'Where are you located?', a: b.address || `We are based in ${city}.` },
      { q: 'What are your opening hours?', a: 'Contact us for current opening hours.' },
    ],
    cta: ind.cta,
    seoTitle: `${name} | ${ind.label} in ${city}`,
    seoDescription: `${name} — ${ind.label.toLowerCase()} in ${city}. ${ind.services.slice(0, 3).join(', ')} and more. Contact us today.`,
    palette: { primary: ind.palette[0], surface: ind.palette[1], ink: ind.palette[2] },
  };
}

export async function generateSpec(b, { existing = null } = {}) {
  if (!aiAvailable()) return { spec: templateSpec(b, existing), engine: 'template' };
  const facts = {
    name: b.name, category: b.category, industry: b.industry, address: b.address, city: b.city, country: b.country,
    phone: b.phone, googleRating: b.rating, googleReviewCount: b.reviews,
    existingWebsite: existing ? { title: existing.title, description: existing.description, textSample: existing.text?.slice(0, 4000) } : null,
  };
  const prompt = `Create the website content for this business${existing ? ' — a modern redesign that keeps their real information, services and voice from the existing site' : ''}.
Return 6 services, 4 highlights and 4 FAQs.

<business_facts>
${JSON.stringify(facts, null, 2)}
</business_facts>`;
  try {
    const spec = await generateStructured({ system: SYSTEM, prompt, schema: SiteSpec, ref: b.id });
    return { spec, engine: 'claude' };
  } catch (e) {
    log('build', `AI generation failed for ${b.name}, using template: ${e.message}`);
    return { spec: templateSpec(b, existing), engine: 'template' };
  }
}
