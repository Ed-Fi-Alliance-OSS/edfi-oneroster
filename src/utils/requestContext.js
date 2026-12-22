// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Request-scoped context.
 *
 * Holds values that belong to one HTTP request (today, its correlation ID) so that code deep
 * in the call chain, such as the query services, can read them without passing them along as
 * parameters. Backed by AsyncLocalStorage, so the context follows the request through awaits,
 * timers and promise callbacks. Outside a request (startup, cron jobs) there is no context.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage();

/**
 * Runs fn inside a new request context.
 * @param {Object} context - values for this request, e.g. { correlationId }
 * @param {Function} fn - called with no arguments inside the context
 * @returns {*} whatever fn returns
 */
export function runWithRequestContext(context, fn) {
  return storage.run(context, fn);
}

/**
 * The correlation ID of the request being handled, or undefined outside a request or when
 * correlation IDs are disabled.
 * @returns {string|undefined}
 */
export function getCorrelationId() {
  return storage.getStore()?.correlationId;
}
