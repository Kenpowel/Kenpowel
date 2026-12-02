// Industry profiles drive palette, imagery, section layout and copy defaults.
// Extend this table to cover more verticals (the roadmap targets 157).
export const INDUSTRIES = {
  dental: { match: /dent|orthodont/i, label: 'Dental Clinic', palette: ['#0e7490', '#ecfeff', '#164e63'], icon: '🦷',
    services: ['General Dentistry', 'Teeth Whitening', 'Orthodontics', 'Dental Implants', 'Pediatric Dentistry', 'Emergency Care'],
    cta: 'Book an appointment', imageQuery: 'modern dental clinic' },
  medical: { match: /clinic|doctor|medical|physio|health|pharma/i, label: 'Clinic', palette: ['#0f766e', '#f0fdfa', '#134e4a'], icon: '🩺',
    services: ['Consultations', 'Diagnostics', 'Preventive Care', 'Family Medicine', 'Vaccinations', 'Follow-up Care'],
    cta: 'Book a consultation', imageQuery: 'medical clinic interior' },
  beauty: { match: /salon|beauty|spa|barber|nail|hair|lash|makeup/i, label: 'Beauty & Wellness', palette: ['#be185d', '#fdf2f8', '#831843'], icon: '💇',
    services: ['Hair Styling', 'Colour & Highlights', 'Manicure & Pedicure', 'Facials', 'Bridal Packages', 'Massage'],
    cta: 'Book your visit', imageQuery: 'luxury beauty salon' },
  restaurant: { match: /restaurant|cafe|coffee|bakery|food|grill|kitchen|shawarma|pizza/i, label: 'Restaurant', palette: ['#b45309', '#fffbeb', '#78350f'], icon: '🍽️',
    services: ['Dine-in', 'Takeaway', 'Delivery', 'Catering', 'Private Events', 'Daily Specials'],
    cta: 'Reserve a table', imageQuery: 'restaurant dining' },
  automotive: { match: /car|auto|garage|tyre|tire|mechanic|vehicle/i, label: 'Automotive Services', palette: ['#1d4ed8', '#eff6ff', '#1e3a8a'], icon: '🚗',
    services: ['Servicing & Maintenance', 'Diagnostics', 'Tyres & Alignment', 'AC Repair', 'Body & Paint', 'Recovery'],
    cta: 'Book a service', imageQuery: 'car workshop' },
  legal: { match: /law|legal|advocate|notary/i, label: 'Legal Services', palette: ['#334155', '#f8fafc', '#0f172a'], icon: '⚖️',
    services: ['Corporate Law', 'Contracts', 'Litigation', 'Real Estate', 'Family Law', 'Legal Consultation'],
    cta: 'Request a consultation', imageQuery: 'law office' },
  realestate: { match: /real estate|property|realty|broker/i, label: 'Real Estate', palette: ['#047857', '#ecfdf5', '#064e3b'], icon: '🏙️',
    services: ['Buying', 'Selling', 'Leasing', 'Property Management', 'Valuations', 'Off-plan Projects'],
    cta: 'Talk to an agent', imageQuery: 'city apartments' },
  fitness: { match: /gym|fitness|yoga|pilates|crossfit|martial/i, label: 'Fitness', palette: ['#dc2626', '#fef2f2', '#7f1d1d'], icon: '🏋️',
    services: ['Personal Training', 'Group Classes', 'Nutrition Plans', 'Yoga', 'Strength & Conditioning', 'Memberships'],
    cta: 'Start your free trial', imageQuery: 'modern gym' },
  construction: { match: /construct|contract|plumb|electric|carpent|paint|clean|maint|hvac|ac repair/i, label: 'Home & Building Services', palette: ['#ca8a04', '#fefce8', '#713f12'], icon: '🛠️',
    services: ['Maintenance', 'Repairs', 'Installations', 'Renovations', 'Annual Contracts', 'Emergency Call-outs'],
    cta: 'Get a free quote', imageQuery: 'construction workers' },
  education: { match: /school|tutor|academy|training|institute|nursery/i, label: 'Education', palette: ['#7c3aed', '#f5f3ff', '#4c1d95'], icon: '🎓',
    services: ['Courses', 'Private Tutoring', 'Exam Preparation', 'Language Classes', 'Workshops', 'Online Learning'],
    cta: 'Enrol now', imageQuery: 'classroom learning' },
  retail: { match: /shop|store|boutique|retail|trading|electronics|furniture|jewel/i, label: 'Retail', palette: ['#4f46e5', '#eef2ff', '#312e81'], icon: '🛍️',
    services: ['New Arrivals', 'Best Sellers', 'Gift Cards', 'Delivery', 'Click & Collect', 'Loyalty Rewards'],
    cta: 'Visit our store', imageQuery: 'retail store' },
  general: { match: /.*/, label: 'Business', palette: ['#0f172a', '#f8fafc', '#020617'], icon: '✨',
    services: ['Consultation', 'Professional Services', 'Customer Support', 'Custom Solutions', 'Maintenance', 'Training'],
    cta: 'Get in touch', imageQuery: 'modern office' },
};

export function detectIndustry(category = '', name = '') {
  const s = `${category} ${name}`;
  for (const [key, ind] of Object.entries(INDUSTRIES)) if (key !== 'general' && ind.match.test(s)) return key;
  return 'general';
}
