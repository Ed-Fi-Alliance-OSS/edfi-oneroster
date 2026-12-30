// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { jest, describe, test, expect, beforeAll } from '@jest/globals';
import { generateKeyPairSync } from 'crypto';
import { SignJWT, importPKCS8 } from 'jose';
import { jwtVerifyWithPem } from '../../src/middleware/jwtVerifyWithPem.js';

const AUDIENCE = 'oneroster-api';
const ISSUER = 'https://issuer.example.org';

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
});

const sign = async (alg, claims = {}) =>
  new SignJWT({ scope: 'roster-core.readonly', ...claims })
    .setProtectedHeader({ alg })
    .setAudience(AUDIENCE)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(await importPKCS8(privateKey, alg));

const unsignedToken = () => {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ aud: AUDIENCE, iss: ISSUER, exp: now + 300 })}.`;
};

const run = async (middleware, token) => {
  const req = { get: name => (name.toLowerCase() === 'authorization' ? `Bearer ${token}` : undefined) };
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  const next = jest.fn();
  await middleware(req, res, next);
  return { req, res, next };
};

describe('jwtVerifyWithPem', () => {
  let middleware;

  beforeAll(() => {
    middleware = jwtVerifyWithPem(publicKey, AUDIENCE, ISSUER);
  });

  test('accepts an RS256 token signed by the configured key', async () => {
    const { req, res, next } = await run(middleware, await sign('RS256'));
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
    expect(req.auth.payload.iss).toBe(ISSUER);
  });

  test.each(['PS256', 'RS512'])('rejects a %s token signed by the same RSA key', async alg => {
    const { res, next } = await run(middleware, await sign(alg));
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  test('rejects an unsigned (alg "none") token', async () => {
    const { res, next } = await run(middleware, unsignedToken());
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});
