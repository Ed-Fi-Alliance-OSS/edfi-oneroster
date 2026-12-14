// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { describe, test, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import YAML from 'yaml';
import { ASSESSMENT_VIEWS } from '../../src/config/assessment-rostering.js';
import { selectArtifactFiles } from '../../standard/assessment-artifacts.js';

// The assessment rostering artifacts as committed: every set that has them defines all four
// objects; Data Standard 4.0 has none (no assessment registration data).
const STANDARD = fileURLToPath(new URL('../../standard/', import.meta.url));
const FILES = ['assessments.sql', 'assessment_offerings.sql', 'assessment_enrollments.sql', 'assessment_auth_orgs.sql'];

const read = (version, set, file) => fs.readFileSync(path.join(STANDARD, version, 'artifacts', set, 'core', file), 'utf8');

// What the OpenAPI fragment says is under metadata.edfi, by view file
const SCHEMAS = YAML.parse(fs.readFileSync(new URL('../../config/swagger-assessment-rostering.yml', import.meta.url), 'utf8')).components.schemas;
const DOCUMENTED_METADATA = Object.entries({
  'assessments.sql': 'assessment', 'assessment_offerings.sql': 'assessmentOffering', 'assessment_enrollments.sql': 'assessmentEnrollment'
}).map(([file, schema]) => {
  const edfi = SCHEMAS[schema].properties.metadata.properties.edfi.properties;
  const naturalKey = Object.keys(edfi.naturalKey.properties);
  return [file, Object.keys(edfi).filter(name => name !== 'naturalKey'), naturalKey];
});
const exists = (version, set, file) => fs.existsSync(path.join(STANDARD, version, 'artifacts', set, 'core', file));

describe.each([
  ['5.2.0', 'pgsql'],
  ['5.2.0', 'mssql'],
  ['6.1.0', 'pgsql'],
  ['6.1.0', 'mssql']
])('standard/%s/artifacts/%s', (version, set) => {
  const texts = FILES.map(file => read(version, set, file)).join('\n');
  const mssql = set.endsWith('mssql');

  test('defines the three views and the helper', () => {
    for (const view of ASSESSMENT_VIEWS) {
      const pattern = mssql
        ? new RegExp(`create\\s+table\\s+oneroster12\\.${view}\\s*\\(`, 'i')
        : new RegExp(`create\\s+materialized\\s+view\\s+if\\s+not\\s+exists\\s+oneroster12\\.${view}\\s+as`, 'i');
      expect([view, pattern.test(texts)]).toEqual([view, true]);
      if (mssql) expect(texts).toContain(`CREATE PROCEDURE oneroster12.sp_refresh_${view}`);
    }
  });

  test('escapes key parts before joining them with a pipe', () => {
    expect(texts).toMatch(mssql ? /REPLACE\(REPLACE\(LOWER\(/ : /replace\(replace\(lower\(/);
  });

  test('lists each subject and grade once, by code point, so both engines list them alike', () => {
    expect(read(version, set, 'assessments.sql')).toMatch(mssql ? /ORDER BY v\.CodeValue\) \+ '\]'\s+FROM \(\s+SELECT DISTINCT d\.CodeValue COLLATE Latin1_General_100_BIN2 AS CodeValue\s/ : /json_agg\(distinct d\.codevalue collate "C" order by d\.codevalue collate "C"\)/);
  });

  test('an offering has one start date and one end date, and its periods in metadata', () => {
    const offerings = read(version, set, 'assessment_offerings.sql');

    expect(offerings).toMatch(mssql ? /\bstartDate NVARCHAR\(32\) NULL/ : /as "startDate",/);
    expect(offerings).toMatch(mssql ? /\bendDate NVARCHAR\(32\) NULL/ : /as "endDate",/);
    expect(offerings).toMatch(mssql ? /AS \[edfi\.testingPeriods\]/ : /'testingPeriods', periods\.periods/);
    expect(offerings).toMatch(mssql ? /\bterms NVARCHAR\(MAX\) NOT NULL/ : /'\[\]'::json as "terms",/);
    // the end date is empty when any period is open-ended
    expect(offerings).toMatch(mssql ? /CASE WHEN COUNT\(\*\) = COUNT\(period\.\[?\w+\]?\) THEN/ : /case when bool_and\(p\."?\w+"? is not null\) then max\(/);
    expect(offerings).not.toMatch(/testingWindows|academicSession/);
  });

  test('assessments and enrollments carry the other fields of the draft model', () => {
    const assessments = read(version, set, 'assessments.sql');
    const enrollments = read(version, set, 'assessment_enrollments.sql');

    expect(assessments).toMatch(mssql ? /\bschoolYear NVARCHAR\(MAX\) NULL/ : /null::json as "schoolYear",/);
    expect(enrollments).toMatch(mssql ? /\bregistrationStatus NVARCHAR\(16\) NOT NULL/ : /'registered' as "registrationStatus",/);
    expect(enrollments).toMatch(mssql ? /\bclass NVARCHAR\(MAX\) NULL/ : /null::json as "class",/);
    expect(enrollments).toContain("'registered'");
  });

  test('links to rostering records are written from the rostering base path', () => {
    const rostering = mssql ? /CONCAT\('([^']*)\/(orgs|users)\/', / : /concat\('([^']*)\/(orgs|users)\/', /;
    const prefixes = [...texts.matchAll(new RegExp(rostering, 'g'))].map(match => match[1]);

    // the assessment's org; the offering's org and participating orgs; the enrollment's user, school,
    // testing org and reporting org
    expect(prefixes).toHaveLength(7);
    expect([...new Set(prefixes)]).toEqual(['/../../rostering/v1p2']);
    expect(texts).toMatch(mssql ? /CONCAT\('\/assessments\/', / : /concat\('\/assessments\/', /);
    expect(texts).toMatch(mssql ? /CONCAT\('\/assessmentOfferings\/', / : /concat\('\/assessmentOfferings\/', /);
  });

  test('no sourcedId formula takes the school: the offering stays one per administration', () => {
    const offerings = read(version, set, 'assessment_offerings.sql');
    const idColumn = mssql ? /offering_sourcedid AS sourcedId|aa\.offering_sourcedid,\n\s+'active'/ : /\)\) as "sourcedId", -- unique ID constructed from natural key of Ed-Fi AssessmentAdministrations/;

    expect(offerings).toMatch(idColumn);
    expect(offerings).not.toMatch(/StudentAssessmentRegistration|studentassessmentregistration/);
  });

  test.each(DOCUMENTED_METADATA)('%s writes the metadata.edfi values the OpenAPI fragment lists', (file, values, naturalKey) => {
    const text = read(version, set, file);
    if (mssql) {
      // FOR JSON PATH names every value by its path, so the two lists have to be the same
      const paths = [...new Set([...text.matchAll(/\[edfi\.([A-Za-z.]+)\]/g)].map(match => match[1]))];
      expect(paths.filter(name => !name.includes('.')).sort()).toEqual([...values].sort());
      expect(paths.filter(name => name.startsWith('naturalKey.')).map(name => name.slice(11)).sort()).toEqual([...naturalKey].sort());
    } else {
      for (const name of [...values, 'naturalKey', ...naturalKey]) expect([name, text.includes(`'${name}',`)]).toEqual([name, true]);
    }
  });

  if (mssql) {
    test('hashes the new sourcedIds as UTF-8, as PostgreSQL does', () => {
      expect(texts).toContain('COLLATE Latin1_General_100_CI_AS_SC_UTF8 AS VARCHAR(MAX)');
    });

    test('sp_refresh_all refreshes the four tables and counts them', () => {
      const orchestration = fs.readFileSync(path.join(STANDARD, version, 'artifacts', set, 'orchestration', 'master_refresh.sql'), 'utf8');
      for (const view of ASSESSMENT_VIEWS) expect(orchestration).toContain(`('${view}')`);
      expect(orchestration).not.toMatch(/ROW_NUMBER\(\) OVER \(ORDER BY table_name\)/);
      expect(orchestration).toContain("' UNION ALL ') WITHIN GROUP (ORDER BY table_name)");
    });

    test('sp_refresh_all skips an assessment table that is not deployed, and one that fails does not stop it', () => {
      const orchestration = fs.readFileSync(path.join(STANDARD, version, 'artifacts', set, 'orchestration', 'master_refresh.sql'), 'utf8');
      expect(orchestration).toContain("OR OBJECT_ID('oneroster12.sp_refresh_' + refresh_order.table_name, 'P') IS NOT NULL");
      expect(orchestration).toContain("OR OBJECT_ID('oneroster12.' + refresh_order.table_name, 'U') IS NOT NULL");
      expect(orchestration).toContain("IF @SkipOnError = 0 AND @CurrentTable NOT LIKE 'assessment%'");
      // ...and it is still raised, after the hook and the final history update
      expect(orchestration.lastIndexOf('EXEC oneroster12.sp_refresh_post_hook')).toBeLessThan(
        orchestration.search(/IF @SkipOnError = 0 AND @ErrorCount > 0\s+RAISERROR\('An assessment table failed/));
    });

    test('holds education organization ids as BIGINT, as Ed-Fi does since Data Standard 5.2', () => {
      expect(texts).not.toMatch(/ducationOrganizationId INT\b/i);
    });
  }
});

describe.each(['pgsql', 'mssql'])('standard/4.0.0/artifacts/%s', set => {
  test('has no assessment rostering artifacts', () => {
    for (const file of FILES) expect([file, exists('4.0.0', set, file)]).toEqual([file, false]);
  });
});

// The deploy scripts leave the assessment files out where the database can't take them, so the
// rostering views still deploy on Data Standard 5.0 and 5.1 (which use the 5.2.0 artifacts)
describe('selectArtifactFiles', () => {
  const files = ['core/academic_sessions.sql', 'core/assessment_auth_orgs.sql', 'core/assessments.sql', 'core/classes.sql',
    'orchestration/master_refresh.sql'];
  const rostering = ['core/academic_sessions.sql', 'core/classes.sql', 'orchestration/master_refresh.sql'];

  test('keeps every file on Data Standard 5.2 and later', () => {
    expect(selectArtifactFiles(files, { hasAssessmentRegistration: true })).toEqual({ files, skipped: [], reason: null });
    expect(selectArtifactFiles(files, { hasAssessmentRegistration: true, sqlServerMajorVersion: 16 }).files).toEqual(files);
  });

  test('leaves the assessment files out without the Assessment Registration tables', () => {
    const selected = selectArtifactFiles(files, { hasAssessmentRegistration: false });
    expect(selected.files).toEqual(rostering);
    expect(selected.skipped).toEqual(['core/assessment_auth_orgs.sql', 'core/assessments.sql']);
    expect(selected.reason).toMatch(/Data Standard before 5\.2/);
  });

  test('leaves them out on SQL Server before 2019', () => {
    const selected = selectArtifactFiles(files, { hasAssessmentRegistration: true, sqlServerMajorVersion: 14 });
    expect(selected.files).toEqual(rostering);
    expect(selected.reason).toBe('SQL Server 14 is older than 2019');
  });

  test('reports nothing when there are no assessment files (Data Standard 4.0)', () => {
    expect(selectArtifactFiles(rostering, { hasAssessmentRegistration: false })).toEqual({ files: rostering, skipped: [], reason: null });
  });
});

