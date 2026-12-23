'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { mountProtectedAssets } = require('../middleware/protected_routes');

test('login portal remains in history; dashboard stays protected', async t => {
  const app = express();
  app.use((req, _res, next) => {
    req.user = req.get('x-test-session') === 'valid' ? { id: 1 } : null;
    next();
  });
  const next = (_req, _res, done) => done();
  mountProtectedAssets(app, {
    root: path.resolve(__dirname, '..'),
    access: { readDocument: next },
    docs: { pdf: next, profile: next }
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const request = (url, valid = false) => fetch('http://127.0.0.1:' + server.address().port + url, {
    redirect: 'manual', headers: valid ? { 'x-test-session': 'valid' } : {}
  });
  for (const url of ['/', '/index.html', '/?verification=required']) {
    const guest = await request(url);
    assert.equal(guest.status, 200);
    assert.equal(guest.headers.get('cache-control'), 'private, no-store');
    assert.match(await guest.text(), /id="loginForm"/);
    const signedIn = await request(url, true);
    assert.equal(signedIn.status, 200);
    assert.match(await signedIn.text(), /id="signedInPanel"/);
    assert.equal(signedIn.headers.get('cache-control'), 'private, no-store');
  }
  for (const url of ['/dashboard.html?page=planning','/dashboard.html?page=billing','/dashboard.html?page=workspace&folder=7','/dashboard.html?checkout=success&session_id=cs_test_dummy']) {
    const guest = await request(url);
    assert.equal(guest.status, 302);
    if(url.includes('billing') || url.includes('checkout')) {
      const target=new URL(guest.headers.get('location'),'http://localhost');
      assert.equal(target.pathname,'/');
      assert.ok(target.searchParams.get('returnTo').startsWith('/dashboard.html?'));
    }else assert.equal(guest.headers.get('location'), '/');
    const signedIn = await request(url, true);
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.headers.get('cache-control'), 'private, no-store');
    assert.match(await signedIn.text(), /id="mainContent"/);
  }
  for (const url of ['/signup.html','/forgot-password.html','/reset-password.html','/verify-email.html','/terms.html','/privacy.html']) {
    assert.equal((await request(url)).status, 200);
    assert.equal((await request(url, true)).status, 200);
  }
});
