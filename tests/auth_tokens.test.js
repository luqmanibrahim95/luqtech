const assert = require('assert');
const { createRawToken, hashToken, isValidEmail } = require('../utils/auth_tokens');

const token = createRawToken();
assert.match(token, /^[a-f0-9]{64}$/);
assert.strictEqual(hashToken(token).length, 64);
assert.strictEqual(hashToken(token), hashToken(token));
assert.notStrictEqual(hashToken(token), hashToken(createRawToken()));
assert.strictEqual(isValidEmail('luqman@gmail.com'), true);
assert.strictEqual(isValidEmail('user@company.com.my'), true);
assert.strictEqual(isValidEmail('not-an-email'), false);
assert.strictEqual(isValidEmail('user @example.com'), false);

console.log('Auth token helper tests passed.');
