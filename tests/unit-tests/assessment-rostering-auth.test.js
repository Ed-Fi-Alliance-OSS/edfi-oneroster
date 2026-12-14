// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { describe, test, expect } from '@jest/globals';
import knex from 'knex';
import AuthorizationQueryService, { AUTH_ENDPOINTS } from '../../src/services/database/AuthorizationQueryService.js';
import { ASSESSMENT_ENDPOINTS } from '../../src/config/assessment-rostering.js';

// The assessment rostering authorization filters (docs/design/assessment-rostering-mappings.md, Authorization), compiled
// with real query builders and no connection.
const pg = knex({ client: 'pg' });
const mssql = knex({ client: 'mssql' });

async function compile(dialect, endpoint, { fullAccess = false } = {}) {
  const service = new AuthorizationQueryService(dialect, 'oneroster12', 'auth');
  // Skip the coverage probe, which needs a database
  service.hasFullEducationOrganizationAccess = async () => fullAccess;

  const filter = await service.getAuthorizationFilter(endpoint, ['255901001']);
  const query = service.applyAuthorizationFilter(dialect.withSchema('oneroster12').from(endpoint).select('sourcedId'), filter);
  return { filter, sql: query.toString() };
}

// Down(C) and Up(C) on the ODS hierarchy, as PostgreSQL compiles them
const ODS_DOWN = 'select "targeteducationorganizationid" from "auth"."educationorganizationidtoeducationorganizationid" where "sourceeducationorganizationid" in (\'255901001\')';
const ODS_UP = 'select "sourceeducationorganizationid" from "auth"."educationorganizationidtoeducationorganizationid" where "targeteducationorganizationid" in (\'255901001\')';

// The keys with an assessmentauthorgs row in reach: its organization in Down, or in Up unless it's the
// assigning organization of an offering that has participants
const helperIds = key => `select "assessmentauthorgs"."${key}" from "oneroster12"."assessmentauthorgs" where "assessmentauthorgs"."${key}" is not null`
  + ' and "assessmentauthorgs"."educationOrganizationId" in ';
const reach = (key, down, up) => `${helperIds(key)}(${down}) union ${helperIds(key)}(${up})`
  + ' and (not "assessmentauthorgs"."orgRole" = \'assigning\' or not exists (select 1 from "oneroster12"."assessmentauthorgs" as "participant"'
  + ' where "participant"."orgRole" = \'participating\''
  + ' and "participant"."assessmentOfferingKey" = "assessmentauthorgs"."assessmentOfferingKey"))';

describe('assessment rostering authorization', () => {
  test('the three endpoints have filters, so the full-access short circuit covers them', () => {
    expect(AUTH_ENDPOINTS).toMatchObject(ASSESSMENT_ENDPOINTS);
  });

  test('assessmentEnrollments skips filtering for a caller who reaches every organization', async () => {
    const { filter, sql } = await compile(pg, 'assessmentenrollments', { fullAccess: true });

    expect(filter.fullAccess).toBe(true);
    expect(sql).toBe('select "sourcedId" from "oneroster12"."assessmentenrollments"');
  });

  // Their organizations include ones the served orgs don't (a vendor that assigns a test), so full
  // coverage of the served orgs doesn't make the filter a no-op
  test.each(['assessments', 'assessmentofferings'])('%s stays filtered for a caller who reaches every organization', async endpoint => {
    const { filter, sql } = await compile(pg, endpoint, { fullAccess: true });

    expect(filter.fullAccess).toBeUndefined();
    expect(sql).toContain('"assessmentauthorgs"');
  });

  describe('assessmentEnrollments: registration school down the hierarchy and the student mapping', () => {
    test('ODS', async () => {
      const { sql } = await compile(pg, 'assessmentenrollments');

      expect(sql).toBe('select "sourcedId" from "oneroster12"."assessmentenrollments"'
        + ` where "assessmentenrollments"."educationOrganizationId" in (${ODS_DOWN})`
        + ' and "assessmentenrollments"."participantUSI" in (select "studentusi" from "auth"."educationorganizationidtostudentusi" where "sourceeducationorganizationid" in (\'255901001\'))');
    });

    test('never looks above the caller, so a testing or reporting organization cannot widen access', async () => {
      const { sql } = await compile(pg, 'assessmentenrollments');

      expect(sql).not.toContain('"targeteducationorganizationid" in (');
      expect(sql).not.toContain('assessmentauthorgs');
    });
  });

  describe('assessmentOfferings: an organization of the offering below the caller, or above it unless only assigning', () => {
    test('ODS', async () => {
      const { sql } = await compile(pg, 'assessmentofferings');

      expect(sql).toBe('select "sourcedId" from "oneroster12"."assessmentofferings"'
        + ` where "assessmentofferings"."authorizationKey" in (${reach('assessmentOfferingKey', ODS_DOWN, ODS_UP)})`);
    });
  });

  describe('assessments: no defining organization, or any organization in reach', () => {
    test('ODS', async () => {
      const { sql } = await compile(pg, 'assessments');

      expect(sql).toBe('select "sourcedId" from "oneroster12"."assessments"'
        + ` where "assessments"."authorizationKey" in (${reach('assessmentKey', ODS_DOWN, ODS_UP)}`
        + ' union select "authorizationKey" from "oneroster12"."assessments" where "definingEducationOrganizationId" is null)');
    });
  });

  test('SQL Server compiles the same filters', async () => {
    const hierarchy = '[auth].[educationorganizationidtoeducationorganizationid]';
    for (const endpoint of Object.values(ASSESSMENT_ENDPOINTS)) {
      const { sql } = await compile(mssql, endpoint);
      expect(sql).toContain(`from [oneroster12].[${endpoint}] where`);
      expect(sql).toContain(hierarchy);
    }
    const { sql } = await compile(mssql, 'assessmentofferings');
    expect(sql).toContain('from [oneroster12].[assessmentauthorgs] where [assessmentauthorgs].[assessmentOfferingKey] is not null');
  });

  test('courses and academic sessions still look up the hierarchy the same way', async () => {
    const service = new AuthorizationQueryService(pg, 'oneroster12', 'auth');

    expect(service.buildAncestorOrgIdsQuery(['255901001']).toString()).toBe(ODS_UP);

    service.hasFullEducationOrganizationAccess = async () => false;
    const courses = await service.getAuthorizationFilter('courses', ['255901001']);
    const sql = courses.apply(pg.from('courses').select('sourcedId')).toString();
    expect(sql).toContain(`or "courses"."educationOrganizationId" in (${ODS_UP})`);
  });
});
