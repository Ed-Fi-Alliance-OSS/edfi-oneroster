// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Loads tests/assessment-fixture.js into an ODS, inside a caller's transaction that is rolled back.
 *
 * PostgreSQL: the caller sets session_replication_role = replica, so triggers and foreign keys don't fire.
 * Ids and columns with a sequence default get explicit values, so no sequence advances.
 *
 * SQL Server has no session_replication_role, so each table the fixture writes gets its foreign keys
 * and triggers disabled in the transaction (ALTER TABLE ... NOCHECK, DISABLE TRIGGER); the rollback
 * restores them. Identity and sequence values are not transactional there, so every identity column and
 * every column defaulting to NEXT VALUE FOR gets an explicit value, and the values are negative: an
 * explicit identity value below the current one leaves the identity where it was.
 *
 * Check, unique and not-null constraints still apply on both. The fixture's rows use the PostgreSQL names
 * (lower case, long names truncated with a hash suffix); on SQL Server, names are matched without regard to
 * case, and a truncated table name matches the one table it is a prefix of.
 */

import { EXPECTATIONS, EXPECTED_COUNTS, FIXTURE, fixtureDescriptors, md5, parseDescriptorUri } from './assessment-fixture.js';

// Explicit ids start far above anything a sample PostgreSQL database holds, and below any identity a
// SQL Server one has issued
const PG_FIRST_ID = 2_000_000_000;
const MSSQL_FIRST_ID = -2_000_000_000;
// PostgreSQL truncates identifiers longer than 63 bytes to 56 characters, '_' and a 6-character hash
const PG_TRUNCATED = /^(.{56})_[0-9a-f]{6}$/;

const quote = identifier => `"${identifier.replace(/"/g, '""')}"`;
const bracket = identifier => `[${identifier.replace(/]/g, ']]')}]`;

/** Rows of a raw query on knex's mssql client. */
export const mssqlRows = result => (Array.isArray(result) ? result : result?.recordset ?? []);

function splitTable(table) {
  const dot = table.indexOf('.');
  return { schema: table.slice(0, dot), name: table.slice(dot + 1) };
}

/** The edfi.descriptor row for a descriptor the database lacks. */
function descriptorRow(uri, alloc) {
  const { namespace, codeValue, type } = parseDescriptorUri(uri);
  const id = alloc();
  return {
    id,
    row: { table: 'edfi.descriptor', values: { descriptorid: id, namespace, codevalue: codeValue, shortdescription: codeValue, discriminator: `edfi.${type}` } }
  };
}

/** JSON text with object keys sorted, so key order never counts as a difference. */
function canonical(value, { sortArrays = false } = {}) {
  const walk = v => {
    if (Array.isArray(v)) {
      const items = v.map(walk);
      return sortArrays ? items.map(item => JSON.stringify(item)).sort().map(text => JSON.parse(text)) : items;
    }
    if (v instanceof Date) return { $date: v.toISOString() };
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map(key => [key, walk(v[key])]));
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

/** Compare one value; returns null when equal, 'order' when only array order differs, else 'value'. */
function compareValues(actual, expected) {
  if (canonical(actual) === canonical(expected)) return null;
  if (canonical(actual, { sortArrays: true }) === canonical(expected, { sortArrays: true })) return 'order';
  return 'value';
}

/** Failures of EXPECTED_COUNTS and EXPECTATIONS against one database's fixture rows. */
export function checkExpectations(addedByView, expectations = EXPECTATIONS, counts = EXPECTED_COUNTS) {
  const failures = [];
  for (const [view, count] of Object.entries(counts)) {
    const actual = addedByView[view]?.length ?? 0;
    if (actual !== count) failures.push(`${view}: ${actual} fixture rows, expected ${count}`);
  }
  for (const expectation of expectations) {
    const label = `${expectation.view} ${expectation.key ?? expectation.id}`;
    const sourcedId = expectation.id ?? md5(expectation.key);
    const row = (addedByView[expectation.view] ?? []).find(candidate => candidate.sourcedId === sourcedId);
    if (expectation.absent) {
      if (row) failures.push(`${label}: present, expected no row`);
      continue;
    }
    if (!row) {
      failures.push(`${label}: no row`);
      continue;
    }
    for (const [column, expected] of Object.entries(expectation.values)) {
      const kind = compareValues(row[column], expected);
      if (kind === null || (kind === 'order' && expectation.unordered?.includes(column))) continue;
      failures.push(`${label} ${column}: ${JSON.stringify(row[column])}, expected ${JSON.stringify(expected)}`);
    }
  }
  return { checked: Object.keys(counts).length + expectations.length, failures };
}

/** Sequences whose last_value differs. */
export function changedSequences(before, after) {
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].filter(name => before.get(name) !== after.get(name)).sort();
}

export async function readPgSequences(client) {
  const { rows } = await client.query(`select schemaname || '.' || sequencename as name, last_value::text as value from pg_sequences`);
  return new Map(rows.map(row => [row.name, row.value]));
}

export async function readDefinitions(client) {
  const { rows } = await client.query(
    `select c.relname as view, pg_get_viewdef(c.oid, true) as sql
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'oneroster12' and c.relkind = 'm'
      order by c.relname`
  );
  if (rows.length === 0) throw new Error('No oneroster12 materialized views: deploy the artifacts first');
  return Object.fromEntries(rows.map(row => [row.view, row.sql]));
}

/** Identity last values by table, as text. */
export async function readIdentities(trx) {
  const rows = mssqlRows(await trx.raw(
    `select object_schema_name(object_id) + '.' + object_name(object_id) as name, cast(last_value as nvarchar(40)) as value
       from sys.identity_columns`
  ));
  return new Map(rows.map(row => [row.name, row.value]));
}

/** Sequence current values, as text. */
export async function readMssqlSequences(trx) {
  const rows = mssqlRows(await trx.raw(
    `select schema_name(schema_id) + '.' + name as name, cast(current_value as nvarchar(40)) as value from sys.sequences`
  ));
  return new Map(rows.map(row => [row.name, row.value]));
}

/** A PostgreSQL-style timestamp with a Z suffix, read as UTC wall-clock time as PostgreSQL does. */
const toMssqlValue = value =>
  (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/.test(value) ? value.slice(0, -1) : value);

export class PgLoader {
  constructor(client) {
    this.client = client;
    this.nextId = PG_FIRST_ID;
    this.columns = new Map();
    this.descriptorIds = new Map();
    this.alloc = () => this.nextId++;
  }

  async tableColumns(schema, name) {
    const key = `${schema}.${name}`;
    if (!this.columns.has(key)) {
      const { rows } = await this.client.query(
        `select a.attname as name, a.attgenerated <> '' as generated, a.attidentity as identity,
                coalesce(pg_get_expr(d.adbin, d.adrelid), '') like 'nextval(%' as sequence
           from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
          where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped`,
        [`${quote(schema)}.${quote(name)}`]
      );
      this.columns.set(key, new Map(rows.map(row => [row.name, row])));
    }
    return this.columns.get(key);
  }

  resolveValue(value) {
    if (value && typeof value === 'object' && '$descriptor' in value) {
      const id = this.descriptorIds.get(value.$descriptor);
      if (id === undefined) throw new Error(`Unresolved descriptor ${value.$descriptor}`);
      return id;
    }
    return value;
  }

  /** Insert one row: every column must exist and not be generated; sequence columns get explicit ids. */
  async insert({ table, values }) {
    const { schema, name } = splitTable(table);
    const columns = await this.tableColumns(schema, name);
    if (columns.size === 0) throw new Error(`No table ${schema}.${name}`);
    const row = {};
    for (const [column, value] of Object.entries(values)) {
      const info = columns.get(column);
      if (!info) throw new Error(`${schema}.${name} has no column ${column}`);
      if (info.generated) throw new Error(`${schema}.${name}.${column} is a generated column`);
      row[column] = this.resolveValue(value);
    }
    for (const [column, info] of columns) {
      if ((info.sequence || info.identity) && !(column in row)) row[column] = this.alloc();
    }
    const names = Object.keys(row);
    const overriding = names.some(column => columns.get(column).identity === 'a') ? ' overriding system value' : '';
    await this.client.query(
      `insert into ${quote(schema)}.${quote(name)} (${names.map(quote).join(', ')})${overriding} values (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
      names.map(column => row[column])
    );
  }

  /** Look up the fixture's descriptors; insert the ones this database lacks. Returns the URIs added. */
  async resolveDescriptors() {
    const uris = fixtureDescriptors(FIXTURE);
    const { rows } = await this.client.query(
      `select namespace || '#' || codevalue as uri, descriptorid as id
         from edfi.descriptor where namespace || '#' || codevalue = any($1)`,
      [uris]
    );
    for (const row of rows) this.descriptorIds.set(row.uri, row.id);
    const added = uris.filter(uri => !this.descriptorIds.has(uri));
    for (const uri of added) {
      const { id, row } = descriptorRow(uri, this.alloc);
      await this.insert(row);
      this.descriptorIds.set(uri, id);
    }
    return added;
  }
}

export class MssqlLoader {
  constructor(trx) {
    this.trx = trx;
    this.nextId = MSSQL_FIRST_ID;
    this.schemaTables = new Map();
    this.tables = new Map();
    this.prepared = new Set();
    this.descriptorIds = new Map();
    this.alloc = () => this.nextId++;
  }

  /** { schema, name } of the SQL Server table a fixture table name refers to. */
  async findTable(table) {
    const { schema, name } = splitTable(table);
    const key = schema.toLowerCase();
    if (!this.schemaTables.has(key)) {
      const rows = mssqlRows(await this.trx.raw(
        `select s.name as [schema], t.name as name from sys.tables t join sys.schemas s on s.schema_id = t.schema_id where s.name = ?`, [schema]
      ));
      this.schemaTables.set(key, rows);
    }
    const tables = this.schemaTables.get(key);
    const exact = tables.filter(t => t.name.toLowerCase() === name.toLowerCase());
    if (exact.length === 1) return exact[0];
    const truncated = PG_TRUNCATED.exec(name);
    if (truncated) {
      const prefix = truncated[1].toLowerCase();
      const matches = tables.filter(t => t.name.length > 63 && t.name.toLowerCase().startsWith(prefix));
      if (matches.length === 1) return matches[0];
    }
    throw new Error(`No single SQL Server table for ${table}`);
  }

  /** Columns by lower-case name, with how each gets its value. */
  async tableColumns({ schema, name }) {
    const key = `${schema}.${name}`;
    if (!this.tables.has(key)) {
      const rows = mssqlRows(await this.trx.raw(
        `select c.name, c.is_identity as [identity], c.is_computed as computed,
                case when d.definition like '%next value for%' then 1 else 0 end as sequence
           from sys.columns c left join sys.default_constraints d on d.object_id = c.default_object_id
          where c.object_id = object_id(?)`,
        [`${bracket(schema)}.${bracket(name)}`]
      ));
      this.tables.set(key, new Map(rows.map(row => [row.name.toLowerCase(), {
        name: row.name, identity: Boolean(row.identity), computed: Boolean(row.computed), sequence: Boolean(row.sequence)
      }])));
    }
    return this.tables.get(key);
  }

  /** Disable the table's foreign keys and triggers for the rest of the transaction. */
  async prepare({ schema, name }) {
    const key = `${schema}.${name}`;
    if (this.prepared.has(key)) return;
    const qualified = `${bracket(schema)}.${bracket(name)}`;
    const keys = mssqlRows(await this.trx.raw(
      `select name from sys.foreign_keys where parent_object_id = object_id(?) and is_disabled = 0`, [qualified]
    ));
    if (keys.length) await this.trx.raw(`alter table ${qualified} nocheck constraint ${keys.map(k => bracket(k.name)).join(', ')}`);
    await this.trx.raw(`disable trigger all on ${qualified}`);
    this.prepared.add(key);
  }

  resolveValue(value) {
    if (value && typeof value === 'object' && '$descriptor' in value) {
      const id = this.descriptorIds.get(value.$descriptor);
      if (id === undefined) throw new Error(`Unresolved descriptor ${value.$descriptor}`);
      return id;
    }
    return toMssqlValue(value);
  }

  /** Insert one row: every column must exist and not be computed; identity and sequence columns get explicit ids. */
  async insert({ table, values }) {
    const target = await this.findTable(table);
    const columns = await this.tableColumns(target);
    if (columns.size === 0) throw new Error(`No table ${target.schema}.${target.name}`);
    const row = new Map();
    for (const [column, value] of Object.entries(values)) {
      const info = columns.get(column.toLowerCase());
      if (!info) throw new Error(`${target.schema}.${target.name} has no column ${column}`);
      if (info.computed) throw new Error(`${target.schema}.${target.name}.${info.name} is a computed column`);
      row.set(info.name, { info, value: this.resolveValue(value) });
    }
    for (const info of columns.values()) {
      if ((info.identity || info.sequence) && !row.has(info.name)) row.set(info.name, { info, value: this.alloc() });
    }
    await this.prepare(target);
    const qualified = `${bracket(target.schema)}.${bracket(target.name)}`;
    const names = [...row.keys()];
    const insert = `insert into ${qualified} (${names.map(bracket).join(', ')}) values (${names.map(() => '?').join(', ')})`;
    // A parameterized query runs in its own batch, so IDENTITY_INSERT goes in the same one
    const identity = [...row.values()].some(({ info }) => info.identity);
    await this.trx.raw(
      identity ? `set identity_insert ${qualified} on; ${insert}; set identity_insert ${qualified} off` : insert,
      names.map(column => row.get(column).value)
    );
  }

  /** Look up the fixture's descriptors; insert the ones this database lacks. Returns the URIs added. */
  async resolveDescriptors() {
    const uris = fixtureDescriptors(FIXTURE);
    const found = mssqlRows(await this.trx.raw(
      `select j.value as uri, d.DescriptorId as id
         from openjson(?) j join edfi.Descriptor d on d.Namespace + '#' + d.CodeValue = j.value`,
      [JSON.stringify(uris)]
    ));
    for (const row of found) {
      this.descriptorIds.set(row.uri, row.id);
    }
    const added = uris.filter(uri => !this.descriptorIds.has(uri));
    for (const uri of added) {
      const { id, row } = descriptorRow(uri, this.alloc);
      await this.insert(row);
      this.descriptorIds.set(uri, id);
    }
    return added;
  }
}
