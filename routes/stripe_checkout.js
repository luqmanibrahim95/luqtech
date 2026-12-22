// Sandbox-only Stripe Checkout. Existing parseUser middleware authenticates the caller.
const express = require('express');
const Stripe = require('stripe');

function createCheckoutRouter({
  env = process.env,
  createStripe = (key) => new Stripe(key)
} = {}) {
  const router = express.Router();

  router.post('/create-checkout-session', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = req.user;
    if (!user?.id) {
      return res.status(401).json({ success: false, message: 'Sila log masuk.' });
    }
    if (Number(user.is_admin) !== 1 || !user.company_id) {
      return res.status(403).json({ success: false, message: 'Hanya admin syarikat boleh memulakan subscription.' });
    }

    const secretKey = String(env.STRIPE_SECRET_KEY || '').trim();
    const priceId = String(env.STRIPE_STANDARD_PRICE_ID || '').trim();
    let origin;
    try {
      const base = new URL(env.APP_BASE_URL || '');
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password ||
          base.pathname !== '/' || base.search || base.hash ||
          (env.NODE_ENV === 'production' && base.protocol !== 'https:')) {
        throw new Error('Invalid app URL');
      }
      origin = base.origin;
    } catch {
      return res.status(503).json({ success: false, message: 'Stripe Sandbox belum dikonfigurasi: APP_BASE_URL.' });
    }

    // Require an authenticated same-origin JSON POST; no price or company ID from the client.
    if (!req.is('application/json') || req.get('origin') !== origin) {
      return res.status(403).json({ success: false, message: 'Permintaan checkout tidak dibenarkan.' });
    }
    if (!secretKey.startsWith('sk_test_') || !/^price_[A-Za-z0-9]+$/.test(priceId)) {
      return res.status(503).json({ success: false, message: 'Stripe Sandbox belum dikonfigurasi.' });
    }

    try {
      const stripe = createStripe(secretKey);
      // Refuse a wrong, inactive, live, or metered Price instead of charging the wrong amount.
      const price = await stripe.prices.retrieve(priceId);
      if (price.livemode !== false || !price.active ||
          price.currency !== 'myr' || price.unit_amount !== 42000 ||
          price.type !== 'recurring' || price.billing_scheme !== 'per_unit' ||
          price.recurring?.interval !== 'month' || price.recurring?.interval_count !== 1 ||
          price.recurring?.usage_type !== 'licensed' || price.transform_quantity ||
          price.custom_unit_amount || price.tiers_mode) {
        return res.status(503).json({ success: false, message: 'Stripe Price mesti RM420 sebulan (Sandbox Standard Plan).' });
      }

      const companyId = String(user.company_id);
      const session = await stripe.checkout.sessions.create({
        ui_mode: 'hosted_page',
        mode: 'subscription',
        billing_address_collection: 'required',
        phone_number_collection: { enabled: false },
        automatic_tax: { enabled: false },
        allow_promotion_codes: false,
        payment_method_collection: 'always',
        submit_type: 'auto',
        name_collection: { business: { enabled: true } },
        integration_identifier: 'hosted_web_0001',
        origin_context: 'web',
        adaptive_pricing: { enabled: false },
        success_url: `${origin}/dashboard.html?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/dashboard.html?checkout=cancelled`,
        line_items: [{ price: priceId, quantity: 1 }],
        client_reference_id: companyId,
        metadata: { company_id: companyId, initiated_by_user_id: String(user.id) },
        subscription_data: { metadata: { company_id: companyId } }
      });

      if (session.livemode !== false || !session.url) {
        return res.status(502).json({ success: false, message: 'Stripe Sandbox Checkout URL tidak tersedia.' });
      }

      // A URL is not proof of payment. Do not activate access or update billing status here.
      return res.json({ success: true, url: session.url });
    } catch (error) {
      // Do not log full Stripe errors, request bodies, or credentials.
      console.error('Stripe Sandbox Checkout failed:', error?.type || error?.name || 'Error', error?.code || '');
      return res.status(502).json({ success: false, message: 'Stripe Checkout gagal. Sila semak konfigurasi Sandbox.' });
    }
  });

  return router;
}

module.exports = createCheckoutRouter;
