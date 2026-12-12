// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Correlation ID configuration
 *
 * CORRELATION_ID_ENABLED          "true" (default) or "false".
 * CORRELATION_ID_HEADER_NAMES     comma-separated request headers to read the ID from, in
 *                                 priority order. The first one is also the response header.
 *                                 Default: X-Correlation-ID,X-Request-ID,Correlation-ID
 * CORRELATION_ID_RESPONSE_HEADER  "true" (default) or "false": whether to echo the ID back.
 *
 * The boolean settings accept only "true" or "false", case-insensitively and ignoring
 * surrounding whitespace; envValidator rejects any other value, and any header name that is
 * not a valid HTTP field name, at startup.
 */

export const DEFAULT_CORRELATION_ID_HEADER_NAMES = ['X-Correlation-ID', 'X-Request-ID', 'Correlation-ID'];

// RFC 9110 field-name: a token.
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function isEnabled(value) {
  return (value || 'true').trim().toLowerCase() !== 'false';
}

function parseHeaderNames(value) {
  return (value || '').split(',').map(name => name.trim()).filter(name => name !== '');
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
 * Request header names to read the correlation ID from, in priority order.
 * @returns {string[]}
 */
export function getCorrelationIdHeaderNames() {
  const configured = parseHeaderNames(process.env.CORRELATION_ID_HEADER_NAMES);
  return configured.length > 0 ? configured : [...DEFAULT_CORRELATION_ID_HEADER_NAMES];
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
  const invalid = parseHeaderNames(process.env.CORRELATION_ID_HEADER_NAMES)
    .filter(name => !HEADER_NAME_PATTERN.test(name));
  if (invalid.length > 0) {
    errors.push('CORRELATION_ID_HEADER_NAMES must be a comma-separated list of valid HTTP header names');
  }
  return errors;
}
