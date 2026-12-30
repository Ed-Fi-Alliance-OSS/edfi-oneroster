// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { jest, describe, test, expect, beforeEach } from '@jest/globals';

// Mock the database service before importing the controller
const mockQueryOne = jest.fn();
const mockQueryMany = jest.fn();
const mockGetDefaultDatabaseService = jest.fn(async () => ({ queryOne: mockQueryOne, queryMany: mockQueryMany }));

jest.unstable_mockModule('../../src/services/database/DatabaseServiceFactory.js', () => ({
  getDefaultDatabaseService: mockGetDefaultDatabaseService,
}));

const controller = await import('../../src/controllers/unified/oneRosterController.js');
const { default: OneRosterQueryService } = await import('../../src/services/database/OneRosterQueryService.js');

function createReq(id = 'abc123') {
  return { params: { id }, odsInstanceId: 1, tenantId: null, odsCacheKey: 'key', educationOrgIds: [] };
}

function createRes() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
}

// Single-record wrapper keys from the OneRoster 1.2 Rostering REST binding
const BY_ID_HANDLERS = [
  ['academicSessionsOne', 'academicSession'],
  ['gradingPeriodsOne', 'academicSession'],
  ['termsOne', 'academicSession'],
  ['classesOne', 'class'],
  ['coursesOne', 'course'],
  ['demographicsOne', 'demographics'],
  ['enrollmentsOne', 'enrollment'],
  ['orgsOne', 'org'],
  ['schoolsOne', 'org'],
  ['usersOne', 'user'],
  ['studentsOne', 'user'],
  ['teachersOne', 'user'],
];

// Subset endpoints and the condition each adds to its parent collection's query
const SUBSET_HANDLERS = [
  ['gradingPeriods', { type: 'gradingPeriod' }],
  ['terms', { type: 'term' }],
  ['schools', { type: 'school' }],
  ['students', { role: 'student' }],
  ['teachers', { role: 'teacher' }],
];

describe('oneRosterController by-id endpoints', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test.each(BY_ID_HANDLERS)('%s wraps the record in "%s"', async (handler, wrapper) => {
    const record = { sourcedId: 'abc123' };
    mockQueryOne.mockResolvedValueOnce(record);
    const res = createRes();

    await controller[handler](createReq(), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ [wrapper]: record });
  });

  test.each(SUBSET_HANDLERS)('%s limits the collection and by-id queries to %p', async (handler, extraWhere) => {
    mockQueryMany.mockResolvedValueOnce([]);
    mockQueryOne.mockResolvedValueOnce({ sourcedId: 'abc123' });

    await controller[handler]({ ...createReq(), query: {} }, createRes());
    await controller[`${handler}One`](createReq(), createRes());

    expect(mockQueryMany).toHaveBeenCalledWith(expect.any(String), expect.anything(), {}, extraWhere, []);
    expect(mockQueryOne).toHaveBeenCalledWith(expect.any(String), 'abc123', extraWhere, [], expect.anything());
  });

  test('returns 404 in the imsx envelope when the record is not found', async () => {
    mockQueryOne.mockResolvedValueOnce(null);
    const res = createRes();

    await controller.demographicsOne(createReq('missing'), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      imsx_codeMajor: 'failure',
      imsx_severity: 'error',
    }));
  });
});

// OneRoster 1.2 names the User agents field "agents" in the REST binding.
describe('users selectable fields', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  async function usersSelectableFields(handler) {
    mockQueryMany.mockResolvedValueOnce([]);
    await controller[handler]({ ...createReq(), query: {} }, createRes());
    return mockQueryMany.mock.calls[0][1].selectableFields;
  }

  test.each(['users', 'students', 'teachers'])('/%s accepts fields=agents', async (handler) => {
    const allowed = await usersSelectableFields(handler);
    const service = new OneRosterQueryService({});

    expect(service.validateAndParseFields('sourcedId,agents', allowed)).toEqual(['sourcedId', 'agents']);
  });

  test.each(['users', 'students', 'teachers'])('/%s rejects fields=agentSourceIds', async (handler) => {
    const allowed = await usersSelectableFields(handler);
    const service = new OneRosterQueryService({});

    expect(() => service.validateAndParseFields('agentSourceIds', allowed))
      .toThrow(expect.objectContaining({ code: 'FILTER_VALIDATION_ERROR' }));
  });
});
