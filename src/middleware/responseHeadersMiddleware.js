// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Minimal response headers for a JSON API.
 *
 * Drops Express's `X-Powered-By` banner and sets `X-Content-Type-Options: nosniff` on every
 * response, so browsers use the declared Content-Type. HTML-only protections (CSP, frame
 * options) don't apply to a JSON API, and HSTS belongs at the TLS terminator.
 */
function noSniff(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
}

/**
 * Applies the response headers to an Express app. Call it before any route is mounted.
 * @param {import('express').Express} app
 */
function applyResponseHeaders(app) {
  app.disable('x-powered-by');
  app.use(noSniff);
}

export { applyResponseHeaders };
