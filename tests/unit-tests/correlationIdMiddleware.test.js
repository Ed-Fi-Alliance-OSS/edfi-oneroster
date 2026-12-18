// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { describe, test, expect } from '@jest/globals';
import pino from 'pino';

import {
  createCorrelationIdMiddleware,
  normalizeCorrelationId,
  MAX_CORRELATION_ID_LENGTH,
} from '../../src/middleware/correlationIdMiddleware.js';
import { getCorrelationId } from '../../src/utils/requestContext.js';
import { requestContextFields } from '../../src/utils/logger.js';
import { DEFAULT_CORRELATION_ID_HEADER_NAME } from '../../src/config/correlation-id-config.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Node lower-cases incoming header names, so the fake request does too.
function fakeRequest(headers = {}, query = {}) {
  return {
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    query,
  };
}

function fakeResponse() {
  const headers = {};
  return { headers, setHeader: (name, value) => { headers[name] = value; } };
}

// Runs the middleware and returns what the next handler saw.
function run(headers, { query, ...options } = {}) {
  const middleware = createCorrelationIdMiddleware({
    headerName: DEFAULT_CORRELATION_ID_HEADER_NAME,
    includeInResponse: true,
    ...options,
  });
  const req = fakeRequest(headers, query);
  const res = fakeResponse();
  let seenInContext;
  middleware(req, res, () => { seenInContext = getCorrelationId(); });
  return { req, res, seenInContext };
}

describe('correlationIdMiddleware', () => {
  test('uses the ID from the correlation-id header by default', () => {
    const { req, res, seenInContext } = run({ 'correlation-id': 'abc-123' });
    expect(req.correlationId).toBe('abc-123');
    expect(seenInContext).toBe('abc-123');
    expect(res.headers).toEqual({ 'correlation-id': 'abc-123' });
  });

  test('generates a UUID when no ID is sent', () => {
    const { req, res, seenInContext } = run({});
    expect(req.correlationId).toMatch(UUID_PATTERN);
    expect(seenInContext).toBe(req.correlationId);
    expect(res.headers['correlation-id']).toBe(req.correlationId);
  });

  test('generates a different ID for each request', () => {
    expect(run({}).req.correlationId).not.toBe(run({}).req.correlationId);
  });

  test('reads only the configured header', () => {
    expect(run({ 'X-Correlation-ID': 'other' }).req.correlationId).toMatch(UUID_PATTERN);
  });

  test('uses a configured header name, matched case-insensitively, and returns it', () => {
    const { req, res } = run({ 'x-correlation-id': 'trace-1' }, { headerName: 'X-Correlation-ID' });
    expect(req.correlationId).toBe('trace-1');
    expect(res.headers).toEqual({ 'X-Correlation-ID': 'trace-1' });
  });

  test('falls back to the correlationId query parameter when the header is absent', () => {
    expect(run({}, { query: { correlationId: 'from-query' } }).req.correlationId).toBe('from-query');
  });

  test('uses the first value of a repeated correlationId query parameter', () => {
    expect(run({}, { query: { correlationId: ['first', 'second'] } }).req.correlationId).toBe('first');
  });

  test('prefers the header over the query parameter', () => {
    const { req } = run({ 'correlation-id': 'from-header' }, { query: { correlationId: 'from-query' } });
    expect(req.correlationId).toBe('from-header');
  });

  test('generates a new ID, without using the query parameter, when the header is invalid', () => {
    const { req } = run({ 'correlation-id': 'bad\nvalue' }, { query: { correlationId: 'from-query' } });
    expect(req.correlationId).toMatch(UUID_PATTERN);
  });

  test('replaces an invalid query parameter value with a generated ID', () => {
    expect(run({}, { query: { correlationId: 'a'.repeat(65) } }).req.correlationId).toMatch(UUID_PATTERN);
  });

  test('does not set a response header when disabled', () => {
    const { req, res } = run({ 'correlation-id': 'abc-123' }, { includeInResponse: false });
    expect(req.correlationId).toBe('abc-123');
    expect(res.headers).toEqual({});
  });

  test('keeps the ID across awaits in later handlers', async () => {
    const middleware = createCorrelationIdMiddleware({
      headerName: DEFAULT_CORRELATION_ID_HEADER_NAME,
      includeInResponse: false,
    });
    const seen = await new Promise(resolve => {
      middleware(fakeRequest({ 'correlation-id': 'async-1' }), fakeResponse(), async () => {
        await new Promise(r => setTimeout(r, 5));
        resolve(getCorrelationId());
      });
    });
    expect(seen).toBe('async-1');
  });

  test('does not leak the ID outside the request', () => {
    run({ 'correlation-id': 'abc-123' });
    expect(getCorrelationId()).toBeUndefined();
  });

  test('adds the ID to log entries written while handling the request', async () => {
    const lines = [];
    const stream = { write: line => lines.push(JSON.parse(line)) };
    const log = pino({ level: 'info', mixin: requestContextFields }, stream).child({ component: 'Test' });
    const middleware = createCorrelationIdMiddleware({
      headerName: DEFAULT_CORRELATION_ID_HEADER_NAME,
      includeInResponse: false,
    });

    log.info('before');
    await new Promise(resolve => {
      middleware(fakeRequest({ 'correlation-id': 'log-1' }), fakeResponse(), async () => {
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

describe('normalizeCorrelationId', () => {
  test.each([
    'abc-123',
    '3f1e5c2a-9b7d-4e1f-8a2b-1c3d5e7f9a0b',
    '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    'has spaces',
    'a/b+c=d|e',
    'a'.repeat(MAX_CORRELATION_ID_LENGTH),
  ])('accepts %s as is', (value) => {
    expect(normalizeCorrelationId(value)).toBe(value);
  });

  test('drops surrounding spaces', () => {
    expect(normalizeCorrelationId('  id-1  ')).toBe('id-1');
  });

  test('allows 64 characters, like the ODS API', () => {
    expect(MAX_CORRELATION_ID_LENGTH).toBe(64);
  });

  test.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['too long', 'a'.repeat(MAX_CORRELATION_ID_LENGTH + 1)],
    ['newline', 'id\nforged log line'],
    ['tab', 'id\tx'],
    ['DEL', 'id\x7F'],
    ['non-ASCII', 'idé'],
    ['array', ['id-1']],
    ['undefined', undefined],
  ])('rejects %s', (_label, value) => {
    expect(normalizeCorrelationId(value)).toBeUndefined();
  });
});
