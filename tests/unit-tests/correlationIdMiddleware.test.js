// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { describe, test, expect } from '@jest/globals';
import pino from 'pino';

import {
  createCorrelationIdMiddleware,
  isValidCorrelationId,
  MAX_CORRELATION_ID_LENGTH,
} from '../../src/middleware/correlationIdMiddleware.js';
import { getCorrelationId } from '../../src/utils/requestContext.js';
import { requestContextFields } from '../../src/utils/logger.js';
import { DEFAULT_CORRELATION_ID_HEADER_NAMES } from '../../src/config/correlation-id-config.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Node lower-cases incoming header names, so the fake request does too.
function fakeRequest(headers = {}) {
  return {
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
  };
}

function fakeResponse() {
  const headers = {};
  return { headers, setHeader: (name, value) => { headers[name] = value; } };
}

// Runs the middleware and returns what the next handler saw.
function run(headers, options = {}) {
  const middleware = createCorrelationIdMiddleware({
    headerNames: DEFAULT_CORRELATION_ID_HEADER_NAMES,
    includeInResponse: true,
    ...options,
  });
  const req = fakeRequest(headers);
  const res = fakeResponse();
  let seenInContext;
  middleware(req, res, () => { seenInContext = getCorrelationId(); });
  return { req, res, seenInContext };
}

describe('correlationIdMiddleware', () => {
  test('uses the ID from the request header', () => {
    const { req, res, seenInContext } = run({ 'X-Correlation-ID': 'abc-123' });
    expect(req.correlationId).toBe('abc-123');
    expect(seenInContext).toBe('abc-123');
    expect(res.headers['X-Correlation-ID']).toBe('abc-123');
  });

  test('generates a UUID when no header is sent', () => {
    const { req, res, seenInContext } = run({});
    expect(req.correlationId).toMatch(UUID_PATTERN);
    expect(seenInContext).toBe(req.correlationId);
    expect(res.headers['X-Correlation-ID']).toBe(req.correlationId);
  });

  test('generates a different ID for each request', () => {
    expect(run({}).req.correlationId).not.toBe(run({}).req.correlationId);
  });

  test('checks the configured headers in priority order', () => {
    const { req } = run({ 'X-Request-ID': 'second', 'Correlation-ID': 'third' });
    expect(req.correlationId).toBe('second');
    expect(run({ 'X-Correlation-ID': 'first', 'X-Request-ID': 'second' }).req.correlationId).toBe('first');
  });

  test('skips an invalid header value and falls through to the next header', () => {
    const { req } = run({ 'X-Correlation-ID': 'has spaces', 'X-Request-ID': 'valid-id' });
    expect(req.correlationId).toBe('valid-id');
  });

  test('replaces an invalid ID with a generated one', () => {
    const { req } = run({ 'X-Correlation-ID': 'bad\nvalue' });
    expect(req.correlationId).toMatch(UUID_PATTERN);
  });

  test('uses custom header names, returning the first one', () => {
    const { req, res } = run(
      { 'X-Trace-Id': 'trace-1' },
      { headerNames: ['X-Amzn-Trace-Id', 'X-Trace-Id'] }
    );
    expect(req.correlationId).toBe('trace-1');
    expect(res.headers).toEqual({ 'X-Amzn-Trace-Id': 'trace-1' });
  });

  test('does not set a response header when disabled', () => {
    const { req, res } = run({ 'X-Correlation-ID': 'abc-123' }, { includeInResponse: false });
    expect(req.correlationId).toBe('abc-123');
    expect(res.headers).toEqual({});
  });

  test('keeps the ID across awaits in later handlers', async () => {
    const middleware = createCorrelationIdMiddleware({
      headerNames: DEFAULT_CORRELATION_ID_HEADER_NAMES,
      includeInResponse: false,
    });
    const seen = await new Promise(resolve => {
      middleware(fakeRequest({ 'X-Request-ID': 'async-1' }), fakeResponse(), async () => {
        await new Promise(r => setTimeout(r, 5));
        resolve(getCorrelationId());
      });
    });
    expect(seen).toBe('async-1');
  });

  test('does not leak the ID outside the request', () => {
    run({ 'X-Correlation-ID': 'abc-123' });
    expect(getCorrelationId()).toBeUndefined();
  });

  test('adds the ID to log entries written while handling the request', async () => {
    const lines = [];
    const stream = { write: line => lines.push(JSON.parse(line)) };
    const log = pino({ level: 'info', mixin: requestContextFields }, stream).child({ component: 'Test' });
    const middleware = createCorrelationIdMiddleware({
      headerNames: DEFAULT_CORRELATION_ID_HEADER_NAMES,
      includeInResponse: false,
    });

    log.info('before');
    await new Promise(resolve => {
      middleware(fakeRequest({ 'X-Correlation-ID': 'log-1' }), fakeResponse(), async () => {
        log.info('during');
        await Promise.resolve();
        log.info('after await');
        resolve();
      });
    });

    expect(lines.map(l => [l.msg, l.correlationId, l.component])).toEqual([
      ['before', undefined, 'Test'],
      ['during', 'log-1', 'Test'],
      ['after await', 'log-1', 'Test'],
    ]);
  });
});

describe('isValidCorrelationId', () => {
  test.each([
    'abc-123',
    '3f1e5c2a-9b7d-4e1f-8a2b-1c3d5e7f9a0b',
    '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    'svc.oneroster:42_a',
    'a'.repeat(MAX_CORRELATION_ID_LENGTH),
  ])('accepts %s', (value) => {
    expect(isValidCorrelationId(value)).toBe(true);
  });

  test.each([
    ['empty', ''],
    ['too long', 'a'.repeat(MAX_CORRELATION_ID_LENGTH + 1)],
    ['spaces', 'has spaces'],
    ['newline', 'id\nforged log line'],
    ['comma (repeated header)', 'id-1, id-2'],
    ['quote', 'id"'],
    ['array', ['id-1']],
  ])('rejects %s', (_label, value) => {
    expect(isValidCorrelationId(value)).toBe(false);
  });
});
