// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'fs';

// The users view is built from twelve hand-maintained SQL artifacts (three Data Standard
// versions x two engines) that must stay in step. These checks read the files, without a
// database, and assert the parts that must be identical everywhere: the staff role rank
// (ONEROSTER-168) and the default StaffClassification mappings (ONEROSTER-118). The view
// logic itself is exercised by the Bruno suite against a live ODS in CI.
const VERSIONS = ['4.0.0', '5.2.0', '6.1.0'];
const ENGINES = ['pgsql', 'mssql'];
const ARTIFACTS = VERSIONS.flatMap(version => ENGINES.map(engine => ({ version, engine })));

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const artifact = ({ version, engine }, file) => read(`standard/${version}/artifacts/${engine}/core/${file}`);
const label = ({ version, engine }) => `${version} ${engine}`;
const withoutComments = sql => sql.split('\n').filter(line => !line.trim().startsWith('--')).join('\n');

const EXPECTED_RANK = [
  ['districtAdministrator', 1],
  ['principal', 2],
  ['siteAdministrator', 3],
  ['teacher', 4],
  ['counselor', 5],
  ['aide', 6]
];

/** The (role, rank) pairs of the role_rank VALUES list (#role_rank on MSSQL). */
const roleRank = (sql, engine) => {
  const start = engine === 'pgsql' ? sql.indexOf('role_rank as (') : sql.indexOf('INTO #role_rank');
  expect(start).toBeGreaterThanOrEqual(0);
  const end = start + sql.slice(start).search(/as r\(role/i);
  expect(end).toBeGreaterThan(start);
  return [...sql.slice(start, end).matchAll(/\('(\w+)',\s*(\d+)\)/g)].map(([, role, rank]) => [role, Number(rank)]);
};

const CLASSIFICATION_NS = 'uri://ed-fi.org/StaffClassificationDescriptor';
const ROLE_NS = 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor';

/** StaffClassification value -> OneRoster role, from the shipped (uncommented) mapping rows. */
const shippedClassificationMappings = sql => {
  const pattern = new RegExp(`\\('${CLASSIFICATION_NS}',\\s*'([^']+)',\\s*'${ROLE_NS}',\\s*'([^']+)'`, 'g');
  return Object.fromEntries([...withoutComments(sql).matchAll(pattern)].map(([, value, role]) => [value, role]));
};

const NEW_DEFAULTS = {
  'School Psychologist': 'counselor',
  'Student Support Services Staff (w/o Psychology)': 'counselor',
  'Library/Media Support Staff': 'aide',
  'Librarian/Media Specialist': 'teacher',
  'Instr Coordinator and Supervisor to the Staff': 'teacher'
};
const LEFT_UNMAPPED = [
  'All Other Support Staff', 'Support Services Staff', 'Other', 'Missing',
  'Operational Support', 'LEA Specialist', 'School Specialist'
];

describe('users view artifacts', () => {
  describe('staff role rank (ONEROSTER-168)', () => {
    test.each(ARTIFACTS.map(a => [label(a), a]))('%s users.sql ranks roles in the agreed order', (_, a) => {
      expect(roleRank(artifact(a, 'users.sql'), a.engine)).toEqual(EXPECTED_RANK);
    });
  });

  describe('only users with a role are returned (ONEROSTER-118)', () => {
    // OneRoster requires roles [1..*]. The view, not the authorization filter, leaves out
    // staff with no role and students and contacts (parents in DS 4.0) with no school, so
    // every client gets the same users. Bruno can't show this in CI: its restricted tokens
    // already hide these users.
    const STAFF_FILTER = { pgsql: /where so\.staff_classification is not null/, mssql: /WHERE sso\.staff_classification IS NOT NULL/ };
    const STUDENT_JOIN = /^\s*join \((?:select distinct studentusi, schoolid from student_orgs)\)|^\s*JOIN #student_school so /im;
    const CONTACT_JOIN = /^\s*join #?(?:contact|parent)_primary_org\b/im;
    const OPTIONAL_SCHOOL_JOIN = /left join (?:\(select distinct studentusi, schoolid from student_orgs\)|#student_school |#?(?:contact|parent)_primary_org\b)/i;

    test.each(ARTIFACTS.map(a => [label(a), a]))('%s users.sql drops staff with no role and people with no school', (_, a) => {
      const sql = withoutComments(artifact(a, 'users.sql'));
      expect(sql).toMatch(STAFF_FILTER[a.engine]);
      expect(sql).toMatch(STUDENT_JOIN);
      expect(sql).toMatch(CONTACT_JOIN);
      expect(sql).not.toMatch(OPTIONAL_SCHOOL_JOIN);
    });

    test.each(ARTIFACTS.map(a => [label(a), a]))('%s users.sql gives staff with no school their district role', (_, a) => {
      const sql = withoutComments(artifact(a, 'users.sql'));
      expect(sql).toMatch(a.engine === 'pgsql' ? /district_staff_role as \(/ : /INTO #district_staff_role\b/);
    });
  });

  describe('default StaffClassification mappings (ONEROSTER-118)', () => {
    const mappings = ARTIFACTS.map(a => [label(a), shippedClassificationMappings(artifact(a, '02_descriptorMappings.sql'))]);

    test.each(mappings)('%s maps the new defaults and leaves the broad values unmapped', (_, map) => {
      expect(map).toMatchObject(NEW_DEFAULTS);
      LEFT_UNMAPPED.forEach(value => expect(map).not.toHaveProperty([value]));
    });

    test('every artifact ships the same StaffClassification mappings', () => {
      const [, first] = mappings[0];
      mappings.slice(1).forEach(([name, map]) => expect({ [name]: map }).toEqual({ [name]: first }));
    });

    test('seedData/descriptorMappings.jsonl matches the SQL and has no placeholder values', () => {
      const seed = read('seedData/descriptorMappings.jsonl')
        .split('\n')
        .filter(line => line.trim())
        .map(line => JSON.parse(line));
      expect(seed.filter(row => row.mappedValue === '?')).toEqual([]);
      const seedMap = Object.fromEntries(
        seed.filter(row => row.namespace === CLASSIFICATION_NS).map(row => [row.value, row.mappedValue])
      );
      expect(seedMap).toEqual(mappings[0][1]);
    });
  });
});
