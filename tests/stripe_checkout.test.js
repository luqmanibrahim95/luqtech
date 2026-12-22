const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const createCheckoutRouter = require('../routes/stripe_checkout');

const ORIGIN = 'http://localhost:3000';
const config = {
  APP_BASE_URL: ORIGIN,
  STRIPE_SECRET_KEY: 'sk_test_mock',
  STRIPE_STANDARD_PRICE_ID: 'price_MockStandard'
};
const admin = { id: 7, company_id: 42, is_admin: 1 };
const standardPrice = {
  livemode: false, active: true, currency: 'myr', unit_amount: 42000,
  type: 'recurring', billing_scheme: 'per_unit',
  recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' }
};

async function request({ user = admin, env = config, origin = ORIGIN,
  contentType = 'application/json', price = standardPrice, fail = false,
  body = { company_id: 999, price: 'price_Wrong', quantity: 99 } } = {}) {
  let params;
  let calls = 0;
  let priceId;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api', createCheckoutRouter({
    env,
    createStripe(key) {
      calls++;
      assert.equal(key, config.STRIPE_SECRET_KEY);
      return {
        prices: { retrieve: async (id) => { priceId = id; return price; } },
        checkout: { sessions: { create: async (value) => {
          params = value;
          if (fail) throw new Error('mock failure');
          return { livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_mock' };
        } } }
      };
    }
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/create-checkout-session`, {
      method: 'POST', headers: { 'Content-Type': contentType, Origin: origin }, body: JSON.stringify(body)
    });
    return { status: res.status, body: await res.json(), calls, params, priceId };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('admin gets hosted subscription URL with all Studio settings and trusted company/price', async () => {
  const result = await request();
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.url, 'https://checkout.stripe.com/c/pay/cs_test_mock');
  assert.equal(result.priceId, config.STRIPE_STANDARD_PRICE_ID);
  assert.deepEqual(result.params, {
    ui_mode: 'hosted_page', mode: 'subscription', billing_address_collection: 'required',
    phone_number_collection: { enabled: false }, automatic_tax: { enabled: false },
    allow_promotion_codes: false, payment_method_collection: 'always', submit_type: 'auto',
    name_collection: { business: { enabled: true } }, integration_identifier: 'hosted_web_0001',
    origin_context: 'web', adaptive_pricing: { enabled: false },
    success_url: ORIGIN + '/dashboard.html?checkout=success&session_id={CHECKOUT_SESSION_ID}',
    cancel_url: ORIGIN + '/dashboard.html?checkout=cancelled',
    line_items: [{ price: config.STRIPE_STANDARD_PRICE_ID, quantity: 1 }],
    client_reference_id: '42', metadata: { company_id: '42', initiated_by_user_id: '7' },
    subscription_data: { metadata: { company_id: '42' } }
  });
});
test('unauthenticated and non-admin requests do not reach Stripe', async () => {
  for (const user of [null, { ...admin, is_admin: 0 }, { ...admin, company_id: null }]) {
    const result = await request({ user });
    assert.equal(result.status, user ? 403 : 401);
    assert.equal(result.calls, 0);
  }
});
test('foreign origins and non-JSON requests are rejected', async () => {
  for (const options of [{ origin: 'https://example.com' }, { contentType: 'text/plain' }]) {
    const result = await request(options);
    assert.equal(result.status, 403);
    assert.equal(result.calls, 0);
  }
});
test('missing config and live keys cannot reach Stripe', async () => {
  for (const env of [{}, { ...config, STRIPE_SECRET_KEY: 'sk_live_mock' }, { ...config, STRIPE_STANDARD_PRICE_ID: 'price_...' }]) {
    const result = await request({ env });
    assert.equal(result.status, 503);
    assert.equal(result.calls, 0);
  }
});
test('incorrect plan, inactive price, and live price do not create a session', async () => {
  for (const price of [
    { ...standardPrice, unit_amount: 4200 }, { ...standardPrice, currency: 'usd' },
    { ...standardPrice, recurring: { ...standardPrice.recurring, interval: 'year' } },
    { ...standardPrice, livemode: true }, { ...standardPrice, active: false },
    { ...standardPrice, transform_quantity: { divide_by: 10, round: 'up' } }
  ]) {
    const result = await request({ price });
    assert.equal(result.status, 503);
    assert.equal(result.params, undefined);
  }
});
test('Stripe errors produce a generic failure without returning the error details', async () => {
  const result = await request({ fail: true });
  assert.equal(result.status, 502);
  assert.equal(result.body.success, false);
  assert.ok(!JSON.stringify(result.body).includes('mock failure'));
});
