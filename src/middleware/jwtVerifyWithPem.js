// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { jwtVerify, importSPKI } from 'jose';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('JwtVerifyWithPem');

function normalizeIssuer(iss) {
  return iss ? iss.replace(/\/+$/, '') : iss;
}

/**
 * Middleware to verify an RS256 JWT using a PEM-encoded public key from config
 * @param {string} publicKeyPem - PEM-encoded public key
 * @param {string} audience - Expected audience
 * @param {string} issuer - Expected issuer
 * @returns Express middleware
 */
function jwtVerifyWithPem(publicKeyPem, audience, issuer) {
  // Replace escaped newlines with real newlines for PEM
  const fixedPem = publicKeyPem.replace(/\\n/g, '\n');
  let publicKeyPromise = null;

  function getPublicKey() {
    if (!publicKeyPromise) {
      publicKeyPromise = importSPKI(fixedPem, 'RS256').catch((err) => {
        // Reset the cached promise on failure to avoid permanently caching a rejected promise
        publicKeyPromise = null;
        throw err;
      });
    }
    return publicKeyPromise;
  }

  const normalizedIssuer = normalizeIssuer(issuer);

  return async function (req, res, next) {
    const authHeader = req.get('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        imsx_codeMajor: 'failure',
        imsx_severity: 'error',
        imsx_description: 'Missing or invalid Authorization header.'
      });
    }
    const token = authHeader.substring(7).trim();
    if (!token) {
      return res.status(401).json({
        imsx_codeMajor: 'failure',
        imsx_severity: 'error',
        imsx_description: 'Missing or invalid Authorization header.'
      });
    }
    try {
      const publicKey = await getPublicKey();
      // Accept any issuer, validate manually after
      const { payload } = await jwtVerify(token, publicKey, {
        algorithms: ['RS256'],
        audience,
        issuer: undefined
      });
      // Normalize both configured and token issuer for comparison
      const tokenIssuer = normalizeIssuer(payload.iss);
      if (tokenIssuer !== normalizedIssuer) {
        throw new Error('Issuer claim mismatch');
      }
      req.auth = { payload };
      next();
    } catch (err) {
      logger.warn({ name: err?.name || 'UnknownError', message: err?.message }, 'JWT verification error');
      return res.status(401).json({
        imsx_codeMajor: 'failure',
        imsx_severity: 'error',
        imsx_description: 'Invalid or expired token.'
      });
    }
  };
}

export { jwtVerifyWithPem };
