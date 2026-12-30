// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import express from 'express';
import { applyResponseHeaders } from '../../src/middleware/responseHeadersMiddleware.js';

describe('applyResponseHeaders', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    applyResponseHeaders(app);
    app.get('/ok', (req, res) => res.json({ ok: true }));
    app.get('/fail', (req, res) => res.status(401).json({ imsx_codeMajor: 'failure' }));

    await new Promise(resolve => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  test.each(['/ok', '/fail', '/no-such-route'])('%s has nosniff and no X-Powered-By', async route => {
    const response = await fetch(`${baseUrl}${route}`);

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.has('x-powered-by')).toBe(false);
  });
});
