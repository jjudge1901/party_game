'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const auth = require('../server/auth');

test('X8: securityHeadersMiddleware enforces hardened CSP without wildcard ws:/wss: and with base-uri/form-action/object-src', () => {
  const headers = {};
  const mw = auth.securityHeadersMiddleware({});
  let nextCalled = false;
  mw(
    {},
    {
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
    },
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, true);
  const csp = headers['content-security-policy'] || '';
  assert.equal(/\bconnect-src[^;]*\bws:/.test(csp), false, `CSP must not allow wildcard ws: in connect-src (got: ${csp})`);
  assert.equal(/\bconnect-src[^;]*\bwss:/.test(csp), false, `CSP must not allow wildcard wss: in connect-src (got: ${csp})`);
  assert.ok(/\bconnect-src\s+'self'(?:;|$)/.test(csp), `CSP must scope connect-src to 'self' (got: ${csp})`);
  assert.ok(/\bbase-uri\s+'none'(?:;|$)/.test(csp), `CSP must include base-uri 'none' (got: ${csp})`);
  assert.ok(/\bform-action\s+'self'(?:;|$)/.test(csp), `CSP must include form-action 'self' (got: ${csp})`);
  assert.ok(/\bobject-src\s+'none'(?:;|$)/.test(csp), `CSP must include object-src 'none' (got: ${csp})`);
});
