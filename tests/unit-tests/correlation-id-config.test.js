// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { describe, test, expect, beforeEach, afterEach } from '@jest/globals';

import {
  DEFAULT_CORRELATION_ID_HEADER_NAME,
  getCorrelationIdHeaderName,
  isCorrelationIdEnabled,
  isCorrelationIdResponseHeaderEnabled,
  validateCorrelationIdConfig,
} from '../../src/config/correlation-id-config.js';

describe('correlation-id-config', () => {
  let originalEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    delete process.env.CORRELATION_ID_ENABLED;
    delete process.env.CORRELATION_ID_RESPONSE_HEADER;
    delete process.env.CORRELATION_ID_HEADER_NAME;
  });

  afterEach(() => {
    Object.keys(process.env).forEach(k => { if (!(k in originalEnv)) delete process.env[k]; });
    Object.assign(process.env, originalEnv);
  });

  test.each([
    ['CORRELATION_ID_ENABLED', isCorrelationIdEnabled],
    ['CORRELATION_ID_RESPONSE_HEADER', isCorrelationIdResponseHeaderEnabled],
  ])('%s defaults to enabled and accepts "false" case-insensitively', (name, isOn) => {
    expect(isOn()).toBe(true);
    process.env[name] = ' FALSE ';
    expect(isOn()).toBe(false);
    process.env[name] = 'true';
    expect(isOn()).toBe(true);
  });

  test('defaults to correlation-id, as in the ODS API, when unset or blank', () => {
    expect(DEFAULT_CORRELATION_ID_HEADER_NAME).toBe('correlation-id');
    expect(getCorrelationIdHeaderName()).toBe('correlation-id');
    process.env.CORRELATION_ID_HEADER_NAME = '  ';
    expect(getCorrelationIdHeaderName()).toBe('correlation-id');
  });

  test('reads a configured header name, trimmed', () => {
    process.env.CORRELATION_ID_HEADER_NAME = ' X-Correlation-ID ';
    expect(getCorrelationIdHeaderName()).toBe('X-Correlation-ID');
  });

  test('reports no errors for valid settings', () => {
    process.env.CORRELATION_ID_ENABLED = 'true';
    process.env.CORRELATION_ID_RESPONSE_HEADER = 'false';
    process.env.CORRELATION_ID_HEADER_NAME = 'X-Request-ID';
    expect(validateCorrelationIdConfig()).toEqual([]);
  });
});
