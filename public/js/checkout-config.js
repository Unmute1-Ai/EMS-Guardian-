// Checkout URLs (Stripe Payment Links). Empty string = not configured:
// the page glue script keeps the CTA hidden — never a dead link.
window.U1_CHECKOUT = {
  buyAssessment: '', // e.g. 'https://buy.stripe.com/…' — per-assessment order
  donate: '',        // e.g. 'https://buy.stripe.com/…' — Payment Link with "pay what you want" pricing (donor picks the amount)
};
