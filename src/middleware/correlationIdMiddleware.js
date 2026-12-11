// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Correlation ID middleware
 *
 * Takes the request's correlation ID from the first configured header that carries a valid
 * one, or generates a UUID, then runs the rest of the request inside a request context so
 * every log entry written while handling it includes the ID (see utils/logger.js). The ID is
 * also exposed as req.correlationId and, unless disabled, returned in the first configured
 * header name.
 *
 * Mount it before any other middleware so the ID covers the whole request.
 */

import { randomUUID } from 'node:crypto';
import { runWithRequestContext } from '../utils/requestContext.js';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('CorrelationId');

// Accept common ID formats (UUIDs, W3C/X-Ray style IDs) while rejecting anything that could
// carry log or header injection, or bloat every log line.
export const MAX_CORRELATION_ID_LENGTH = 128;
const CORRELATION_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;

/**
 * Whether a client-supplied correlation ID is acceptable as is.
 * @param {*} value
 * @returns {boolean}
 */
export function isValidCorrelationId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_CORRELATION_ID_LENGTH
    && CORRELATION_ID_PATTERN.test(value);
}

/**
 * Builds the middleware.
 * @param {Object} options
 * @param {string[]} options.headerNames - request headers to read, in priority order; the
 *   first is also the response header name
 * @param {boolean} options.includeInResponse - whether to set the response header
 * @returns {Function} Express middleware
 */
export function createCorrelationIdMiddleware({ headerNames, includeInResponse }) {
  const requestHeaders = headerNames.map(name => name.toLowerCase());
  const responseHeader = headerNames[0];

  return function correlationIdMiddleware(req, res, next) {
    let correlationId;
    let rejected = false;
    for (const header of requestHeaders) {
      const value = req.headers[header];
      if (value === undefined) continue;
      if (isValidCorrelationId(value)) {
        correlationId = value;
        break;
      }
      rejected = true;
    }
    if (!correlationId) {
      correlationId = randomUUID();
    }

    req.correlationId = correlationId;
    if (includeInResponse) {
      res.setHeader(responseHeader, correlationId);
    }

    runWithRequestContext({ correlationId }, () => {
      if (rejected) {
        // The rejected value itself is not logged: it is client input that failed validation.
        logger.debug('Ignored an invalid correlation ID header; generated a new ID');
      }
      next();
    });
  };
}
