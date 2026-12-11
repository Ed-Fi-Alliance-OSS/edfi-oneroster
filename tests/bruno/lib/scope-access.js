// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

// Runs the scope access tests for one scope set. Call it from the tests block of
// a request that POSTs to {{oauthUrl}} for a token with exactly those scopes:
//
//   const { runAccessMatrix } = require('./lib/scope-access.js');
//   await runAccessMatrix(test, expect, bru, { label: 'roster.readonly', scopes: ['roster'], res });
//
// `res` is the token response. The token check lives here too, so every scope set
// checks its token the same way and a failed token request skips the endpoints.
// It compares only the OneRoster scopes the token response lists, so `scopes: []`
// checks a token that holds no OneRoster scope (its `scope` may be missing or empty).
// `scopes` are keys of SCOPES in lib/access-matrix.js. It creates one test for the
// token and one per endpoint in ENDPOINTS, named `<label> › <endpoint> → <status>`.

const { SCOPES, ENDPOINTS, expectedStatus } = require('./access-matrix.js');
const { sendRequest } = require('./request.js');
const { expectAllowed, expectForbidden } = require('./assertions.js');

async function runAccessMatrix(test, expect, bru, { label, scopes, res }) {
  const requested = scopes.map((key) => {
    if (!SCOPES[key]) throw new Error(`Unknown scope key '${key}' in ${label}`);
    return SCOPES[key];
  });
  const token = res.getBody()?.access_token;
  const granted = (res.getBody()?.scope || '').split(/\s+/).filter(Boolean);
  const oneRosterScopes = Object.values(SCOPES);
  const grantedOneRoster = granted.filter((scope) => oneRosterScopes.includes(scope));
  const tokenOk = res.getStatus() === 200 && typeof token === 'string' && token.length > 0;

  const tokenTestName = requested.length > 0
    ? 'token holds only the requested scope'
    : 'token holds no OneRoster scope';
  test(`${label} › ${tokenTestName}`, function() {
    expect(res.getStatus(), 'token request HTTP status').to.equal(200);
    expect(token, 'access_token').to.be.a('string').and.not.be.empty;
    expect([...grantedOneRoster].sort(), `granted OneRoster scopes (token scope: '${res.getBody()?.scope ?? ''}')`)
      .to.deep.equal([...requested].sort());
  });

  // Without a token every endpoint check would fail for the same reason, so the
  // failed token test above is the only failure reported.
  if (!tokenOk) return;

  const baseUrl = `${bru.getEnvVar('oneRosterUrl')}/${bru.getEnvVar('rosterPath')}`;
  for (const [endpoint, { collection }] of Object.entries(ENDPOINTS)) {
    const expected = expectedStatus(requested, endpoint);
    await test(`${label} › ${endpoint} → ${expected}`, async function() {
      const response = await sendRequest(bru, { url: `${baseUrl}/${endpoint}?limit=1`, token });
      if (expected === 200) {
        expectAllowed(expect, endpoint, response, collection);
      } else {
        expectForbidden(expect, endpoint, response, collection);
      }
    });
  }
}

module.exports = { runAccessMatrix };
