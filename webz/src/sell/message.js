// Personalised, honest outreach copy. Always: who we are, why we're writing, the preview link, a real opt-out.
import config from '../config.js';
import { unsubUrl } from './compliance.js';
import { fmt, PLANS } from '../pay/plans.js';

const reasonText = {
  none: 'we could not find a website for your business',
  broken: 'your current website did not load properly when we checked it',
  outdated: 'your current website looks like it could use a refresh — for example it is not easy to use on mobile phones',
};

export function composeMessage(b, site, { step = 0, channel = 'email' } = {}) {
  const preview = `${config.publicUrl}/p/${site.slug}`;
  const why = reasonText[b.website_status] || 'we think a new website could help you win more customers';
  const kind = site.kind === 'redesign' ? 'a free redesign concept of your website' : 'a free website concept for your business';
  const price = `${fmt(PLANS.start.setup)} one-time + ${fmt(PLANS.start.monthly)}/month (hosting, SSL, updates included)`;

  if (step > 0) {
    return {
      subject: `Re: ${b.name} — your website concept`,
      body: `Hello ${b.name} team,

Just a short follow-up: the website concept we prepared for you is still available here:
${preview}

If it is not of interest, no problem — you will not hear from us again.

${config.brand.senderName}
${config.brand.postalAddress}
Opt out: ${unsubUrl(b.id)}`,
    };
  }

  const body = `Hello ${b.name} team,

I'm writing from ${config.brand.company}'s WEBZ studio in ${b.city || 'the UAE'}. While looking at local ${b.category || 'businesses'}, ${why}${b.rating ? ` — which is a shame, given your ${Number(b.rating).toFixed(1)}★ rating from ${b.reviews} Google reviews` : ''}.

So we built ${kind}, using the public information on your Google listing:
${preview}

If you like it, you can make it yours online in a few minutes — ${price}. You can ask for changes before paying. If not, simply ignore this message.

Kind regards,
${config.brand.senderName}
${config.brand.supportEmail}${config.brand.whatsapp ? ' · WhatsApp ' + config.brand.whatsapp : ''}
${config.brand.postalAddress}

You received this one-off business message because your business is publicly listed. To never hear from us again: ${unsubUrl(b.id)}`;

  return {
    subject: channel === 'email' ? `${b.name}: we designed a website for you (free preview)` : `Website concept for ${b.name}`,
    body,
  };
}
