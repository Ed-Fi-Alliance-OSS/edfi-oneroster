// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

// ONEROSTER-160: on /enrollments a missing endDate (or beginDate) is open-ended, so
// endDate>=/> and beginDate<=/< also match rows without a value. These tests build
// real queries with knex for both engines, without a database, and check the SQL.

import { describe, test, expect, beforeEach } from '@jest/globals';
import knex from 'knex';
import OneRosterQueryService from '../../src/services/database/OneRosterQueryService.js';

const ENROLLMENTS_CONFIG = {
  defaultSortField: '',
  allowedFilterFields: ['sourcedId', 'status', 'dateLastModified', 'role', 'primary',
    'beginDate', 'endDate'],
  selectableFields: ['sourcedId', 'role', 'beginDate', 'endDate'],
  openEndedDateFields: { endDate: 'upper', beginDate: 'lower' }
};

// academicsessions keeps the default behaviour: no openEndedDateFields
const SESSIONS_CONFIG = {
  defaultSortField: '',
  allowedFilterFields: ['sourcedId', 'startDate', 'endDate'],
  selectableFields: ['sourcedId', 'startDate', 'endDate']
};

const EDORG_IDS = [255901];

// Runs queryMany against a knex instance that has no connection: the query is
// captured as SQL when queryMany awaits it, and resolves to no rows.
async function captureSql(client, endpoint, config, filter) {
  const service = new OneRosterQueryService(knex({ client }));
  service.authService = {
    getAuthorizationFilter: async () => ({ field: 'educationOrganizationId', values: EDORG_IDS }),
    applyAuthorizationFilter: (query, authFilter) => query.whereIn(authFilter.field, authFilter.values)
  };

  let captured = null;
  const baseQuery = service.baseQuery.bind(service);
  service.baseQuery = (name) => {
    const builder = baseQuery(name);
    builder.then = (resolve, reject) => {
      captured = builder.toSQL();
      return Promise.resolve([]).then(resolve, reject);
    };
    return builder;
  };

  await service.queryMany(endpoint, config, { filter }, null, EDORG_IDS);
  return captured;
}

// The WHERE clause of a captured query, from WHERE up to ORDER BY
function whereOf({ sql }) {
  return sql.slice(sql.indexOf(' where '), sql.indexOf(' order by '));
}

describe.each([
  ['pg', '"', '"'],
  ['mssql', '[', ']']
])('open-ended enrollment dates (%s)', (client, open, close) => {
  const q = (name) => `${open}${name}${close}`;

  test('endDate>= also matches a missing endDate, grouped inside the user filter', async () => {
    const result = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG, "endDate>='2026-12-08'");

    expect(whereOf(result)).toBe(
      ` where ${q('educationOrganizationId')} in (?) and ((${q('endDate')} >= ? or ${q('endDate')} is null))`
    );
    expect(result.bindings).toEqual(expect.arrayContaining([255901, '2026-12-08']));
  });

  test('beginDate<= also matches a missing beginDate', async () => {
    const result = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG, "beginDate<='2026-12-08'");

    expect(whereOf(result)).toContain(`((${q('beginDate')} <= ? or ${q('beginDate')} is null))`);
  });

  test('the current-enrollments filter groups each date condition', async () => {
    const result = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG,
      "beginDate<='2026-12-08' AND endDate>='2026-12-08'");

    expect(whereOf(result)).toBe(
      ` where ${q('educationOrganizationId')} in (?) and ((${q('beginDate')} <= ? or ${q('beginDate')} is null)`
      + ` and (${q('endDate')} >= ? or ${q('endDate')} is null))`
    );
  });

  test('strict comparisons (> and <) are open-ended too', async () => {
    const after = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG, "endDate>'2026-12-08'");
    const before = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG, "beginDate<'2026-12-08'");

    expect(whereOf(after)).toContain(`(${q('endDate')} > ? or ${q('endDate')} is null)`);
    expect(whereOf(before)).toContain(`(${q('beginDate')} < ? or ${q('beginDate')} is null)`);
  });

  test.each([
    ["endDate='2026-12-08'", 'endDate', '= ?'],
    ["endDate<'2026-12-08'", 'endDate', '< ?'],
    ["endDate<='2026-12-08'", 'endDate', '<= ?'],
    ["beginDate>='2026-12-08'", 'beginDate', '>= ?'],
    ["beginDate>'2026-12-08'", 'beginDate', '> ?'],
    ["beginDate='2026-12-08'", 'beginDate', '= ?']
  ])('%s is unchanged: no null branch', async (filter, field, comparison) => {
    const result = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG, filter);

    expect(whereOf(result)).toBe(
      ` where ${q('educationOrganizationId')} in (?) and (${q(field)} ${comparison})`
    );
  });

  test("endDate!= is unchanged: no null branch", async () => {
    const result = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG, "endDate!='2026-12-08'");

    expect(whereOf(result)).not.toContain('is null');
  });

  test('with OR, the open-ended condition stays grouped and the authorization filter still applies', async () => {
    const result = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG,
      "endDate>='2026-12-08' OR role='teacher'");

    expect(whereOf(result)).toBe(
      ` where ${q('educationOrganizationId')} in (?) and ((${q('endDate')} >= ? or ${q('endDate')} is null)`
      + ` or (${q('role')} = ?))`
    );
  });

  test('an open-ended clause joined with OR is grouped inside its own OR branch', async () => {
    const result = await captureSql(client, 'enrollments', ENROLLMENTS_CONFIG,
      "role='teacher' OR endDate>='2026-12-08'");

    expect(whereOf(result)).toBe(
      ` where ${q('educationOrganizationId')} in (?) and (${q('role')} = ?`
      + ` or ((${q('endDate')} >= ? or ${q('endDate')} is null)))`
    );
  });

  test("other endpoints' date filters are unchanged", async () => {
    const result = await captureSql(client, 'academicsessions', SESSIONS_CONFIG, "endDate>='2026-12-08'");

    expect(whereOf(result)).toBe(` where ${q('educationOrganizationId')} in (?) and (${q('endDate')} >= ?)`);
  });
});

describe('date values on open-ended fields', () => {
  let service;

  beforeEach(() => {
    service = new OneRosterQueryService(knex({ client: 'pg' }));
  });

  test.each([
    "endDate>='2026-12-08T00:00:00Z'",
    "endDate>='2026-12-8'",
    "endDate>='12/08/2026'",
    "endDate>='2026-02-30'",
    "endDate>='2026-13-01'",
    "beginDate<=''",
    "beginDate<='today'",
    "endDate='2026-12'",
    "endDate~'2026-12'"
  ])('%s is rejected as a filter validation error', (filter) => {
    const query = knex({ client: 'pg' }).table('enrollments');

    expect(() => service.applyOneRosterFilters(query, filter,
      ENROLLMENTS_CONFIG.allowedFilterFields, ENROLLMENTS_CONFIG.openEndedDateFields))
      .toThrow(expect.objectContaining({
        code: 'FILTER_VALIDATION_ERROR',
        message: expect.stringMatching(/must be a date in YYYY-MM-DD format/)
      }));
  });

  test.each(["endDate>='2026-12-08'", "beginDate<='2024-02-29'"])('%s is accepted', (filter) => {
    const query = knex({ client: 'pg' }).table('enrollments');

    expect(() => service.applyOneRosterFilters(query, filter,
      ENROLLMENTS_CONFIG.allowedFilterFields, ENROLLMENTS_CONFIG.openEndedDateFields)).not.toThrow();
  });

  test('date fields on other endpoints keep accepting any value', () => {
    const query = knex({ client: 'pg' }).table('academicsessions');

    expect(() => service.applyOneRosterFilters(query, "endDate>='2026-12-08T00:00:00Z'",
      SESSIONS_CONFIG.allowedFilterFields)).not.toThrow();
  });
});
