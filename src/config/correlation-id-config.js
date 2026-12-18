// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Correlation ID configuration
 *
 * CORRELATION_ID_ENABLED          "true" (default) or "false".
 * CORRELATION_ID_HEADER_NAME      request header to read the ID from, also used for the
 *                                 response. Default: correlation-id, as in the ODS API.
 * CORRELATION_ID_RESPONSE_HEADER  "true" (default) or "false": whether to echo the ID back.
 *
 * The boolean settings accept only "true" or "false", case-insensitively and ignoring
 * surrounding whitespace; envValidator rejects any other value, and a header name that is
 * not a valid HTTP field name, at startup.
 */

export const DEFAULT_CORRELATION_ID_HEADER_NAME = 'correlation-id';

// RFC 9110 field-name: a token.
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function isEnabled(value) {
  return (value || 'true').trim().toLowerCase() !== 'false';
}

function configuredHeaderName() {
  return (process.env.CORRELATION_ID_HEADER_NAME || '').trim();
}

/**
 * Whether the API reads, generates and logs correlation IDs.
 * @returns {boolean}
 */
export function isCorrelationIdEnabled() {
  return isEnabled(process.env.CORRELATION_ID_ENABLED);
}

/**
 * Whether the correlation ID is returned in a response header.
 * @returns {boolean}
 */
export function isCorrelationIdResponseHeaderEnabled() {
  return isEnabled(process.env.CORRELATION_ID_RESPONSE_HEADER);
}

/**
 * Request header to read the correlation ID from, also used for the response.
 * @returns {string}
 */
export function getCorrelationIdHeaderName() {
  return configuredHeaderName() || DEFAULT_CORRELATION_ID_HEADER_NAME;
}

/**
 * Configuration problems, as messages for envValidator. Empty when the settings are valid.
 * @returns {string[]}
 */
export function validateCorrelationIdConfig() {
  const errors = [];
  ['CORRELATION_ID_ENABLED', 'CORRELATION_ID_RESPONSE_HEADER'].forEach(name => {
    if (process.env[name]) {
      const value = process.env[name].trim().toLowerCase();
      if (value !== 'true' && value !== 'false') {
        errors.push(`${name} must be either "true" or "false" if set`);
      }
    }
  });
  const headerName = configuredHeaderName();
  if (headerName && !HEADER_NAME_PATTERN.test(headerName)) {
    errors.push('CORRELATION_ID_HEADER_NAME must be a valid HTTP header name');
  }
  return errors;
}
