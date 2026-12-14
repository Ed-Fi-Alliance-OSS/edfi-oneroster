#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Assessment rostering authorization matrix: what each caller of tests/assessment-fixture.js's
 * ASSESSMENT_VISIBILITY sees, through the service's own OneRosterQueryService and
 * AuthorizationQueryService. Nothing is kept: everything runs in one transaction, which is rolled back.
 *
 * PostgreSQL:
 *   1. The fixture is loaded with triggers and foreign keys off, plus the ed-org hierarchy rows the
 *      triggers would have written.
 *   2. Every oneroster12 materialized view is recreated as a plain view in a scratch schema, so it reads
 *      the fixture without refreshing (or locking) the real views.
 *   3. The fixture's rows in the assessment views are checked against EXPECTED_COUNTS and EXPECTATIONS.
 *   4. For each caller, the collection, single-record and sub-collection queries run against the
 *      scratch schema with the caller's ed-org claim, and the fixture rows returned are compared with
 *      the expected ones. The callers: each of ASSESSMENT_VISIBILITY's organizations, the pairs in
 *      ASSESSMENT_CLAIM_PAIRS (the union of what each sees), and one claiming every published
 *      organization (ASSESSMENT_FULL_ACCESS_VISIBILITY). Offerings and enrollments must include nothing
 *      outside the fixture, except for the full-access caller.
 *
 *   5. Two pairs of records whose keys differ only in case are added (CASE_PAIRS), and each caller must
 *      see only the one its organizations can see. SQL Server's keys ignore case, so it can't hold them.
 *
 * SQL Server (--engine mssql): the oneroster12 objects are tables filled by refresh procedures, so
 * step 2 runs the oneroster12.sp_refresh_<table> procedures inside the transaction instead (in
 * sp_refresh_all's order; sp_refresh_all itself refuses an open transaction): the real tables hold
 * the fixture until the rollback, and readers of them wait until then. Run it against a copy of the ODS,
 * not one serving traffic. Identity values the refresh history uses are not rolled back.
 *
 * Usage:
 *   ODS_PG="host=...;port=5432;username=...;password=...;database=EdFi_Ods" node tests/assessment-auth-matrix.js
 *   ODS_MSSQL="server=...;database=...;user id=...;password=...;encrypt=false" node tests/assessment-auth-matrix.js --engine mssql
 * The login must be a superuser on PostgreSQL (session_replication_role), and able to ALTER TABLE and set
 * IDENTITY_INSERT on SQL Server. The assessment artifacts must be deployed.
 */

import path from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';
import knexFactory from 'knex';
import pg from 'pg';
import { parseConnectionString } from '../src/config/multi-tenancy-config.js';
import { buildKnexConfig, buildPostgresClientOptions } from '../src/config/db-connection.js';
import OneRosterQueryService from '../src/services/database/OneRosterQueryService.js';
import AuthorizationQueryService from '../src/services/database/AuthorizationQueryService.js';
import {
  ASSESSMENT_VISIBILITY, ASSESSMENT_FIXTURE_IDS, ASSESSMENT_CLAIM_PAIRS, ASSESSMENT_FULL_ACCESS_VISIBILITY,
  CASE_PAIR_IDS, CASE_PAIR_VISIBILITY, EXPECTATIONS, EXPECTED_COUNTS, FIXTURE, toCasePairRows, toOdsHierarchyRows, toOdsRows
} from './assessment-fixture.js';
import {
  PgLoader, MssqlLoader, changedSequences, checkExpectations, mssqlRows, readDefinitions, readIdentities,
  readMssqlSequences, readPgSequences
} from './assessment-fixture-loaders.js';

const SCRATCH = 'oneroster12_authmatrix';
const VIEWS = ['assessments', 'assessmentofferings', 'assessmentenrollments'];
const PARENTS = { assessmentofferings: ['assessments', 'assessmentSourcedId'], assessmentenrollments: ['assessmentofferings', 'assessmentOfferingSourcedId'] };
const CONFIG = { defaultSortField: '', allowedFilterFields: ['sourcedId'], selectableFields: ['sourcedId'] };
const AUTH_ORGS = 'assessmentauthorgs';
// The order sp_refresh_all runs them in
const REFRESH_ORDER = ['academicsessions', 'orgs', 'courses', 'classes', 'demographics', 'users', 'enrollments', ...VIEWS, AUTH_ORGS];

// The ODS stores UTC in timestamp columns; read them that way whatever this machine's time zone
const TIMESTAMP_WITHOUT_TIME_ZONE = 1114;
pg.types.setTypeParser(TIMESTAMP_WITHOUT_TIME_ZONE, value => new Date(`${value.replace(' ', 'T')}Z`));

const fixtureRowsToLoad = alloc => [...toOdsRows(FIXTURE, alloc), ...toOdsHierarchyRows(FIXTURE)];

/** A PostgreSQL array literal, for an array parameter knex would otherwise spread into a list. */
const arrayLiteral = values => `{${values.map(value => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;

/** The pg-style query(sql, params) PgLoader uses, on a knex transaction. */
function clientFor(trx) {
  return {
    query: (sql, params = []) => trx.raw(
      sql.replace(/\$\d+/g, '?'),
      params.map(value => (Array.isArray(value) ? arrayLiteral(value) : value))
    )
  };
}

const sorted = values => [...values].sort();
const sameSet = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const union = lists => [...new Set(lists.flat())];

/** The callers and what each should see; the full-access claim is every published organization. */
async function matrixCallers(trx, schema) {
  const single = Object.entries(ASSESSMENT_VISIBILITY).map(([org, expected]) => ({ name: org, claim: [org], expected, fixtureOnly: true }));
  const pairs = ASSESSMENT_CLAIM_PAIRS.map(pair => ({
    name: pair.join('+'),
    claim: pair.map(String),
    expected: Object.fromEntries(VIEWS.map(view => [view, union(pair.map(org => ASSESSMENT_VISIBILITY[org][view]))])),
    fixtureOnly: true
  }));
  const published = await trx.withSchema(schema).from('orgs').distinct('educationOrganizationId');
  const full = { name: 'full access', claim: published.map(row => String(row.educationOrganizationId)), expected: ASSESSMENT_FULL_ACCESS_VISIBILITY, fixtureOnly: false };
  return [...single, ...pairs, full];
}

/**
 * Run each caller's collection, single-record and sub-collection queries against the views in schema, through the service's own query and authorization services, and record what differs from
 * ASSESSMENT_VISIBILITY.
 */
async function checkCallers(trx, schema, failures, report) {
  const service = new OneRosterQueryService(trx, schema);
  service.authService = new AuthorizationQueryService(trx, schema);

  const fixtureIds = Object.fromEntries(VIEWS.map(view => [view, new Set(ASSESSMENT_FIXTURE_IDS[view])]));

  for (const { name: caller, claim, expected, fixtureOnly } of await matrixCallers(trx, schema)) {
    report.callers++;
    if (!fixtureOnly) {
      report.checks++;
      if (!(await service.authService.hasFullEducationOrganizationAccess(claim))) {
        failures.push(`${caller}: the claim doesn't reach every published organization`);
      }
    }
    const visible = {};
    for (const view of VIEWS) {
      const parentColumn = PARENTS[view]?.[1];
      const rows = await service.queryMany(view, parentColumn ? { ...CONFIG, selectableFields: ['sourcedId', parentColumn] } : CONFIG,
        { limit: '500' }, null, claim);
      visible[view] = rows;
      const ids = rows.map(row => row.sourcedId);
      const seen = ids.filter(id => fixtureIds[view].has(id));
      report.checks++;
      if (!sameSet(seen, expected[view])) {
        failures.push(`${caller} ${view}: sees ${sorted(seen).join(', ') || 'none'}; expected ${sorted(expected[view]).join(', ') || 'none'}`);
      }
      // Grand Bend's assessments have no defining organization, so everyone sees them; nothing else
      // outside the fixture may leak to a fixture caller
      if (view !== 'assessments' && fixtureOnly) {
        report.checks++;
        const outside = ids.filter(id => !fixtureIds[view].has(id));
        if (outside.length) failures.push(`${caller} ${view}: ${outside.length} row(s) outside the fixture`);
      }

      for (const id of fixtureIds[view]) {
        report.checks++;
        const one = await service.queryOne(view, id, null, claim, ['sourcedId']);
        if (Boolean(one) !== expected[view].includes(id)) {
          failures.push(`${caller} ${view}/${id}: single record ${one ? 'visible' : 'hidden'}, expected ${one ? 'hidden' : 'visible'}`);
        }
      }

      // A sub-collection shows the visible children of the parent, so every visible child appears
      // under its parent and nothing else does
      if (PARENTS[view]) {
        const [parentView, column] = PARENTS[view];
        for (const parentId of fixtureIds[parentView]) {
          report.checks++;
          const children = await service.queryMany(view, CONFIG, { limit: '500' }, { [column]: parentId }, claim);
          const all = await service.queryMany(view, { ...CONFIG, selectableFields: ['sourcedId', column] }, { limit: '500' }, null, null);
          const expectedChildren = all.filter(row => row[column] === parentId && expected[view].includes(row.sourcedId)).map(row => row.sourcedId);
          if (!sameSet(children.map(row => row.sourcedId), expectedChildren)) {
            failures.push(`${caller} ${parentView}/${parentId}/${view}: ${children.length} row(s), expected ${expectedChildren.length}`);
          }
        }
      }
    }

    // Every reference the caller receives resolves for them: an enrollment's offering and an
    // offering's assessment are visible too
    for (const [view, [parentView, column]] of Object.entries(PARENTS)) {
      const parents = new Set(visible[parentView].map(row => row.sourcedId));
      report.checks++;
      const dangling = visible[view].filter(row => !parents.has(row[column]));
      if (dangling.length) failures.push(`${caller} ${view}: ${dangling.length} row(s) whose ${parentView.replace(/s$/, '')} the caller can't see`);
    }
  }
}

/**
 * Two records whose keys differ only in case share a sourcedId. Each caller must get the one its
 * organizations can see, in the collection and by id, and not the other.
 */
async function checkCasePairs(trx, schema, failures, report) {
  const service = new OneRosterQueryService(trx, schema);
  service.authService = new AuthorizationQueryService(trx, schema);
  const config = { ...CONFIG, selectableFields: ['sourcedId', 'metadata'] };
  const identifier = row => row.metadata.edfi.naturalKey.administrationIdentifier ?? row.metadata.edfi.naturalKey.assessmentIdentifier;

  for (const [org, expected] of Object.entries(CASE_PAIR_VISIBILITY)) {
    for (const [view, id] of Object.entries(CASE_PAIR_IDS)) {
      report.checks += 2;
      const rows = await service.queryMany(view, config, { limit: '500' }, null, [org]);
      const seen = rows.filter(row => row.sourcedId === id).map(identifier);
      if (!sameSet(seen, expected[view])) {
        failures.push(`${org} ${view} with keys differing only in case: sees ${sorted(seen).join(', ') || 'none'}; expected ${expected[view].join(', ') || 'none'}`);
      }
      const one = await service.queryOne(view, id, null, [org], ['sourcedId', 'metadata']);
      if (one ? !expected[view].includes(identifier(one)) : expected[view].length > 0) {
        failures.push(`${org} ${view}/${id}: got ${one ? identifier(one) : 'nothing'}; expected ${expected[view].join(' or ') || 'nothing'}`);
      }
    }
  }
}

/** Check rows by view against EXPECTED_COUNTS and the expectations, and add the result to the report. */
function checkValues(rowsByView, expectations, counts, failures, report) {
  const { checked, failures: failed } = checkExpectations(rowsByView, expectations, counts);
  report.checks += checked;
  report.values = `${checked - failed.length}/${checked}`;
  failures.push(...failed.map(failure => `fixture value: ${failure}`));
}

/** The fixture's EXPECTATIONS for the four assessment views, against the scratch schema. */
async function checkPostgresFixtureValues(trx, failures, report) {
  const rowsByView = {};
  for (const view of VIEWS) {
    rowsByView[view] = await trx.withSchema(SCRATCH).from(view).whereIn('sourcedId', ASSESSMENT_FIXTURE_IDS[view]);
  }
  rowsByView[AUTH_ORGS] = await trx.withSchema(SCRATCH).from(AUTH_ORGS).whereIn('assessmentSourcedId', ASSESSMENT_FIXTURE_IDS.assessments);
  checkValues(rowsByView, EXPECTATIONS, EXPECTED_COUNTS, failures, report);
}

async function runPostgres(connectionString) {
  const knex = knexFactory({
    client: 'pg',
    connection: buildPostgresClientOptions(parseConnectionString(connectionString, 'postgres')),
    pool: { min: 1, max: 1 }
  });
  const failures = [];
  const report = { callers: 0, checks: 0 };
  const rollback = new Error('rollback');
  try {
    const sequencesBefore = await readPgSequences(clientFor(knex));
    await knex.transaction(async trx => {
      const client = clientFor(trx);
      await trx.raw('set local session_replication_role = replica');
      await trx.raw(`set local lock_timeout = '5s'`);
      await trx.raw(`set local statement_timeout = '120s'`);

      const definitions = await readDefinitions(client);
      for (const view of [...VIEWS, AUTH_ORGS]) {
        if (!definitions[view]) throw new Error(`oneroster12.${view} is not deployed`);
      }

      const loader = new PgLoader(client);
      await loader.resolveDescriptors();
      for (const row of fixtureRowsToLoad(loader.alloc)) await loader.insert(row);

      await trx.raw(`create schema ${SCRATCH}`);
      for (const [view, sql] of Object.entries(definitions)) {
        await trx.raw(`create view ${SCRATCH}.${view} as ${sql.replace(/;\s*$/, '')}`);
      }

      await checkPostgresFixtureValues(trx, failures, report);
      await checkCallers(trx, SCRATCH, failures, report);

      for (const row of toCasePairRows(loader.alloc)) await loader.insert(row);
      await checkCasePairs(trx, SCRATCH, failures, report);
      throw rollback;
    }).catch(error => {
      if (error !== rollback) throw error;
    });

    const changed = changedSequences(sequencesBefore, await readPgSequences(clientFor(knex)));
    if (changed.length) failures.push(`sequences changed: ${changed.join(', ')}`);
    const { rows } = await knex.raw(`select count(*)::int as n from edfi.student where studentuniqueid like 'FX-%'`);
    if (rows[0].n !== 0) failures.push(`${rows[0].n} fixture student(s) left after rollback`);
    const scratch = await knex.raw('select count(*)::int as n from pg_namespace where nspname = ?', [SCRATCH]);
    if (scratch.rows[0].n !== 0) failures.push(`scratch schema ${SCRATCH} left after rollback`);
  } finally {
    await knex.destroy();
  }
  return { failures, report };
}

// What the rollback must restore on SQL Server: disabled foreign keys and triggers, and the fixture's rows
const MSSQL_STATE = `select (select count(*) from sys.foreign_keys where is_disabled = 1) as foreignKeys,
                            (select count(*) from sys.triggers where is_disabled = 1) as triggers`;

/** Fixture rows in the oneroster12 assessment tables. */
async function mssqlFixtureRows(knex) {
  let n = 0;
  for (const view of VIEWS) {
    const ids = ASSESSMENT_FIXTURE_IDS[view];
    const [row] = mssqlRows(await knex.raw(
      `select count(*) as n from oneroster12.${view} where sourcedId in (${ids.map(() => '?').join(', ')})`, ids
    ));
    n += row.n;
  }
  return n;
}

// Columns whose driver type differs by engine (numbers and timestamps); the PostgreSQL run checks them
const ENGINE_TYPED_COLUMNS = new Set(['dateLastModified', 'educationOrganizationId', 'definingEducationOrganizationId']);

/** A JSON column is text on SQL Server; parse it as the service does. */
function parseJsonText(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']')))) return value;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

/** The fixture's EXPECTATIONS for the three assessment tables, against the refreshed tables. */
async function checkMssqlFixtureValues(trx, failures, report) {
  const rowsByView = {};
  for (const view of VIEWS) {
    const ids = ASSESSMENT_FIXTURE_IDS[view];
    const rows = mssqlRows(await trx.raw(
      `select * from oneroster12.${view} where sourcedId in (${ids.map(() => '?').join(', ')})`, ids
    ));
    rowsByView[view] = rows.map(row => Object.fromEntries(Object.entries(row).map(([column, value]) => [column, parseJsonText(value)])));
  }
  const expectations = EXPECTATIONS.filter(expectation => VIEWS.includes(expectation.view)).map(expectation => (expectation.absent
    ? expectation
    : { ...expectation, values: Object.fromEntries(Object.entries(expectation.values).filter(([column]) => !ENGINE_TYPED_COLUMNS.has(column))) }));
  const counts = Object.fromEntries(VIEWS.map(view => [view, EXPECTED_COUNTS[view]]));
  checkValues(rowsByView, expectations, counts, failures, report);
}

async function runMssql(connectionString) {
  const config = buildKnexConfig('mssql', parseConnectionString(connectionString, 'mssql'), { pool: { min: 1, max: 1 } });
  config.connection.requestTimeout = 300000;
  const knex = knexFactory(config);
  const failures = [];
  const report = { callers: 0, checks: 0 };
  const rollback = new Error('rollback');
  try {
    const identitiesBefore = await readIdentities(knex);
    const sequencesBefore = await readMssqlSequences(knex);
    const [stateBefore] = mssqlRows(await knex.raw(MSSQL_STATE));
    await knex.transaction(async trx => {
      await trx.raw('set lock_timeout 5000');

      const tables = mssqlRows(await trx.raw(`select name from sys.tables where schema_id = schema_id('oneroster12')`))
        .map(row => row.name.toLowerCase());
      for (const view of VIEWS) {
        if (!tables.includes(view)) throw new Error(`oneroster12.${view} is not deployed`);
      }

      const loader = new MssqlLoader(trx);
      await loader.resolveDescriptors();
      for (const row of fixtureRowsToLoad(loader.alloc)) await loader.insert(row);

      // sp_refresh_all refuses to run inside a transaction, so run the per-table procedures it runs, in
      // its order. Each commits a nested transaction; a failed one rolls back ours too.
      const [{ last }] = mssqlRows(await trx.raw('select coalesce(max(history_id), 0) as last from oneroster12.refresh_history'));
      const procedures = new Set(mssqlRows(await trx.raw(
        `select lower(name) as name from sys.procedures where schema_id = schema_id('oneroster12')`
      )).map(row => row.name));
      for (const table of REFRESH_ORDER.filter(name => procedures.has(`sp_refresh_${name}`))) {
        await trx.raw(`exec oneroster12.sp_refresh_${table}`);
        const [{ open }] = mssqlRows(await trx.raw('select @@trancount as [open]'));
        if (open !== 1) throw new Error(`sp_refresh_${table} left @@TRANCOUNT at ${open}`);
      }
      const refreshed = mssqlRows(await trx.raw(
        'select table_name as name, status from oneroster12.refresh_history where history_id > ?', [last]
      ));
      const notRefreshed = refreshed.filter(row => row.status !== 'Success').map(row => `${row.name} ${row.status}`);
      if (refreshed.length === 0 || notRefreshed.length) {
        throw new Error(`refresh: ${notRefreshed.join(', ') || 'no tables refreshed'}`);
      }

      await checkMssqlFixtureValues(trx, failures, report);
      await checkCallers(trx, 'oneroster12', failures, report);
      throw rollback;
    }).catch(error => {
      if (error !== rollback) throw error;
    });

    // The refresh history's identity values are used up, as any rolled-back insert's are
    const identities = changedSequences(identitiesBefore, await readIdentities(knex)).filter(name => !name.startsWith('oneroster12.'));
    if (identities.length) failures.push(`identities changed: ${identities.join(', ')}`);
    const sequences = changedSequences(sequencesBefore, await readMssqlSequences(knex));
    if (sequences.length) failures.push(`sequences changed: ${sequences.join(', ')}`);
    const [stateAfter] = mssqlRows(await knex.raw(MSSQL_STATE));
    if (stateAfter.foreignKeys !== stateBefore.foreignKeys || stateAfter.triggers !== stateBefore.triggers) {
      failures.push(`disabled foreign keys ${stateBefore.foreignKeys} -> ${stateAfter.foreignKeys}, triggers ${stateBefore.triggers} -> ${stateAfter.triggers} after rollback`);
    }
    const [students] = mssqlRows(await knex.raw(`select count(*) as n from edfi.Student where StudentUniqueId like 'FX-%'`));
    if (students.n !== 0) failures.push(`${students.n} fixture student(s) left after rollback`);
    const projected = await mssqlFixtureRows(knex);
    if (projected !== 0) failures.push(`${projected} fixture row(s) left in the oneroster12 assessment tables after rollback`);
  } finally {
    await knex.destroy();
  }
  return { failures, report };
}

const ENGINES = {
  pgsql: { env: 'ODS_PG', run: runPostgres },
  mssql: { env: 'ODS_MSSQL', run: runMssql }
};

async function main() {
  const { values } = parseArgs({ options: { engine: { type: 'string', default: 'pgsql' } } });
  const engine = ENGINES[values.engine];
  if (!engine) throw new Error('--engine takes pgsql or mssql');
  if (!process.env[engine.env]) throw new Error(`Set ${engine.env}`);

  const { failures, report } = await engine.run(process.env[engine.env]);
  console.log(`${report.callers} callers, ${report.checks - failures.length}/${report.checks} checks met (fixture values ${report.values}); rolled back`);
  for (const failure of failures) console.log(`  ${failure}`);
  console.log(failures.length === 0 ? 'AUTH MATRIX: all callers as expected' : `AUTH MATRIX: ${failures.length} problem(s)`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`assessment-auth-matrix: ${error.message}`);
    process.exit(2);
  });
}
