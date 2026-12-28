// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

// LEA client baseline checks (ONEROSTER-59). Call it from the tests block of a
// .bru request:
//
//   const { runLeaBaselines } = require('./lib/lea-baselines.js');
//   await runLeaBaselines(test, expect, bru, { token: bru.getEnvVar('lea-odsApiToken') });
//
// For each endpoint below it asks for `maxPageSize` records and checks HTTP 200
// and that the count equals the data set's baseline. Each endpoint is its own
// named test, e.g. `lea client › classes → 1954 records`.

const { ENDPOINTS } = require('./access-matrix.js');
const { sendRequest } = require('./request.js');
const { expectAllowed } = require('./assertions.js');

// Endpoint path -> the Bruno variable holding its baseline. Each E2E env file
// (environments/*.env) sets the values as LEA_*_TOTAL.
const BASELINES = {
  academicSessions: 'leaAcademicSessionsTotal',
  orgs: 'leaOrgsTotal',
  courses: 'leaCoursesTotal',
  classes: 'leaClassesTotal'
};

async function runLeaBaselines(test, expect, bru, { token }) {
  const baseUrl = `${bru.getEnvVar('oneRosterUrl')}/${bru.getEnvVar('rosterPath')}`;
  const maxPageSize = Number(bru.getEnvVar('maxPageSize'));

  for (const [endpoint, variable] of Object.entries(BASELINES)) {
    const { collection } = ENDPOINTS[endpoint];
    const raw = String(bru.getEnvVar(variable) ?? '').trim();
    const baseline = /^\d+$/.test(raw) ? Number(raw) : null;
    const name = baseline === null ? 'baseline not set' : `${baseline} records`;

    await test(`lea client › ${endpoint} → ${name}`, async function() {
      const response = await sendRequest(bru, { url: `${baseUrl}/${endpoint}?limit=${maxPageSize}`, token });
      expectAllowed(expect, endpoint, response, collection);
      const count = response.body[collection].length;
      // A missing baseline fails with the count this run returned, which is how
      // a new data set gets its value.
      expect(baseline, `${variable} is not set for this data set; this run returned ${count} records`)
        .to.not.be.null;
      expect(baseline, `${variable} exceeds maxPageSize, so one page can't hold the whole view`)
        .to.be.at.most(maxPageSize);
      expect(count, `${endpoint} record count`).to.equal(baseline);
    });
  }
}

module.exports = { runLeaBaselines };
