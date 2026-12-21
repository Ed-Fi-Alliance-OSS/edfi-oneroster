// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Correlation ID middleware
 *
 * Follows the Ed-Fi ODS API's RequestCorrelationMiddleware, since the two are deployed
 * together: the ID comes from the configured request header or, only when that header is
 * absent, from the `correlationId` query parameter. A missing or invalid value gets a
 * generated UUID. The rest of the request runs inside a request context so every log entry
 * written while handling it includes the ID (see utils/logger.js). The ID is also exposed as
 * req.correlationId and, unless disabled, returned in the same header.
 *
 * Mount it before any other middleware so the ID covers the whole request.
 */

import { randomUUID } from 'node:crypto';
import { runWithRequestContext } from '../utils/requestContext.js';
import { getLogger } from '../utils/logger.js';

const logger = getLogger('CorrelationId');

export const CORRELATION_ID_QUERY_PARAMETER = 'correlationId';

// Same limit as the ODS API.
export const MAX_CORRELATION_ID_LENGTH = 64;

// Printable ASCII. The ODS API accepts anything but control and line-separator characters;
// non-ASCII is rejected here too because the ID is echoed in a response header.
const CORRELATION_ID_PATTERN = /^[\x20-\x7E]+$/;

/**
 * The client-supplied correlation ID, trimmed, or undefined if it isn't acceptable.
 * @param {*} value
 * @returns {string|undefined}
 */
export function normalizeCorrelationId(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0
    && trimmed.length <= MAX_CORRELATION_ID_LENGTH
    && CORRELATION_ID_PATTERN.test(trimmed)
    ? trimmed
    : undefined;
}

/**
 * Builds the middleware.
 * @param {Object} options
 * @param {string} options.headerName - request header to read; also the response header
 * @param {boolean} options.includeInResponse - whether to set the response header
 * @returns {Function} Express middleware
 */
export function createCorrelationIdMiddleware({ headerName, includeInResponse }) {
  const requestHeader = headerName.toLowerCase();

  return function correlationIdMiddleware(req, res, next) {
    // The query parameter is read only when the header is absent; a header that is present
    // but invalid gets a new ID, as in the ODS API.
    let supplied = req.headers[requestHeader];
    if (supplied === undefined) {
      supplied = req.query?.[CORRELATION_ID_QUERY_PARAMETER];
      if (Array.isArray(supplied)) supplied = supplied[0];
    }
    const clientId = normalizeCorrelationId(supplied);
    const correlationId = clientId ?? randomUUID();

    req.correlationId = correlationId;
    if (includeInResponse) {
      res.setHeader(headerName, correlationId);
    }

    runWithRequestContext({ correlationId }, () => {
      if (supplied !== undefined && !clientId) {
        // The rejected value itself is not logged: it is client input that failed validation.
        logger.debug('Ignored an invalid correlation ID; generated a new ID');
      }
      next();
    });
  };
}
