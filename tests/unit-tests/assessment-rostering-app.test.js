// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import crypto from 'node:crypto';
import { jest, describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import { SignJWT } from 'jose';

// The real src/app.js with the flag on and off, with tokens signed by a throwaway key. Only the
// database service is mocked.
const mockQueryMany = jest.fn(async () => [{ sourcedId: 'a' }]);
jest.unstable_mockModule('../../src/services/database/DatabaseServiceFactory.js', () => ({
  getDefaultDatabaseService: async () => ({ queryMany: mockQueryMany, queryOne: async () => ({ sourcedId: 'a' }) })
}));

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const ENV = {
  DB_TYPE: 'postgres',
  OAUTH2_ISSUERBASEURL: 'https://localhost/api',
  OAUTH2_AUDIENCE: 'https://localhost/oneroster-api',
  OAUTH2_TOKENSIGNINGALG: 'RS256',
  OAUTH2_PUBLIC_KEY_PEM: publicKey.export({ type: 'spki', format: 'pem' })
};
const ASSESSMENT_BASE = '/ims/oneroster/assessment-registration/v1p0';
const token = () => new SignJWT({
  scope: 'https://purl.imsglobal.org/spec/or/v1p2/scope/roster.readonly',
  educationOrganizationId: '255901001',
  odsInstances: JSON.stringify({ OdsInstances: [{ OdsInstanceId: 1, OdsInstanceContext: [] }] })
}).setProtectedHeader({ alg: 'RS256' }).setIssuer(ENV.OAUTH2_ISSUERBASEURL).setAudience(ENV.OAUTH2_AUDIENCE)
  .setExpirationTime('5m').sign(privateKey);
const COLLECTIONS = ['assessments', 'assessmentOfferings', 'assessmentEnrollments'];

describe.each([['on', 'true'], ['off', 'false']])('src/app.js with assessment rostering %s', (state, flag) => {
  let savedEnv, server, base;

  beforeAll(async () => {
    mockQueryMany.mockClear();
    savedEnv = { ...process.env };
    Object.assign(process.env, ENV, { ASSESSMENT_ROSTERING_ENABLED: flag });
    // The flag is read when the module loads; the query string gives each state its own copy
    const { default: app } = await import(`../../src/app.js?flag=${state}`);
    server = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
    process.env = savedEnv;
  });

  test.each(COLLECTIONS)('%s is not served without a token', async collection => {
    const res = await fetch(`${base}${ASSESSMENT_BASE}/${collection}`);
    expect(res.status).toBe(401);
    expect(mockQueryMany).not.toHaveBeenCalled();
  });

  test.each(COLLECTIONS)(`%s ${state === 'on' ? 'is served' : 'answers 404'} with a valid token`, async collection => {
    const res = await fetch(`${base}${ASSESSMENT_BASE}/${collection}`, { headers: { authorization: `Bearer ${await token()}` } });
    expect(res.status).toBe(state === 'on' ? 200 : 404);
    if (state === 'on') expect(await res.json()).toHaveProperty(collection);
  });

  test('assessment requests go through the rate limiter', async () => {
    const res = await fetch(`${base}${ASSESSMENT_BASE}/assessments`);
    expect(res.headers.get('ratelimit-limit')).toBeTruthy();
  });

  test('rostering still needs a token', async () => {
    expect((await fetch(`${base}/ims/oneroster/rostering/v1p2/orgs`)).status).toBe(401);
  });

  test(`discovery ${state === 'on' ? 'lists' : 'does not list'} the service`, async () => {
    const { urls } = await (await fetch(`${base}/`)).json();
    if (state === 'on') expect(urls.assessmentRegistrationApi).toContain(ASSESSMENT_BASE);
    else expect(urls).not.toHaveProperty('assessmentRegistrationApi');
  });
});
