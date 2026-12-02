// WEBZ product catalogue. Amounts are in the smallest currency unit (fils for AED).
export const PLANS = {
  start: {
    id: 'start', name: 'WEBZ START', setup: 500_00, monthly: 100_00, pages: 5,
    features: ['Up to 5 pages', 'AI-generated content and images', 'Mobile-responsive design',
      'WhatsApp integration', 'Contact enquiry form', 'SSL, hosting and basic maintenance'],
  },
  pro: {
    id: 'pro', name: 'WEBZ PRO', setup: 1000_00, monthly: 200_00, pages: 15,
    features: ['Everything in START', 'Up to 15 pages', 'Appointment bookings',
      'Advanced SEO configuration', 'Customer enquiry dashboard', 'Multilingual website options'],
  },
  ai: {
    id: 'ai', name: 'WEBZ AI', setup: 1500_00, monthly: 350_00, pages: 15,
    features: ['Everything in PRO', 'AI website chatbot', 'AI lead qualification',
      'CRM integration', 'Automated customer follow-ups', 'Business analytics'],
  },
  shop: {
    id: 'shop', name: 'WEBZ SHOP', setup: 2000_00, monthly: 500_00, pages: 30,
    features: ['E-commerce website', 'Product catalogue', 'Shopping cart', 'Online payment integration',
      'Order management', 'Inventory management', 'Customer accounts'],
  },
};

export const ADDONS = {
  email: { name: 'Business email (per user)', monthly: 25_00 },
  seo: { name: 'Advanced SEO', monthly: 150_00 },
  receptionist: { name: 'AI receptionist', monthly: 250_00 },
  whatsapp_crm: { name: 'WhatsApp AI CRM', monthly: 250_00 },
  spokecast: { name: 'SpokeCast social media management', monthly: 350_00 },
  leadgen: { name: 'AI lead generation', monthly: 500_00 },
  sales_agents: { name: 'Automated sales agents', monthly: 750_00 },
  aixo_office: { name: 'Complete AIXO AI Office', monthly: 1499_00 },
};

export const fmt = (minor, cur = 'AED') => `${cur} ${(minor / 100).toLocaleString('en-US')}`;
