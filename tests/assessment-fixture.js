// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

/**
 * Synthetic Ed-Fi data for the assessment rostering views (docs/design/assessment-rostering-mappings.md):
 * cases the sample database doesn't have. A second district, a testing service center that OneRoster
 * doesn't publish, offerings assigned at each level, several and open-ended testing periods, a student at
 * two schools, and keys with delimiters, mixed case and a non-ASCII character, with the schools, people and
 * associations they need.
 *
 * The data is described once, by natural key, and toOdsRows writes it to the ODS/API 7.3 tables (Data
 * Standard 5.2 names). Only the tables and columns the views read are filled, so the loaders in
 * tests/assessment-fixture-loaders.js turn triggers and foreign keys off, in a transaction that
 * tests/assessment-auth-matrix.js rolls back.
 *
 * EXPECTATIONS is what the assessment views produce from these rows, and ASSESSMENT_VISIBILITY is what
 * each caller may see of them.
 */

import crypto from 'crypto';

const EDFI = 'uri://ed-fi.org';
// No OneRoster descriptor mapping uses this namespace, so its descriptors are unmapped even where the
// code value matches a mapped one.
const UNMAPPED = 'uri://fixture.edfi-oneroster.test';
const descriptor = (type, codeValue, namespace = EDFI) => `${namespace}/${type}#${codeValue}`;

export const SEA = 9900;
export const LEA = 990001;
export const CHARTER_LEA = 990002; // an LEA with no state education agency
export const HIGH = 990001001;
export const MIDDLE = 990001002;
export const LAB = 990009001; // a school with no LEA
// Assessment rostering: LEA is district A (schools HIGH and MIDDLE), LEA_B district B
export const LEA_B = 990003;
export const SCHOOL_B1 = 990003001;
export const SERVICE_CENTER = 990800; // an organization the orgs view doesn't publish

const LAST_MODIFIED = '2026-02-01T08:00:00Z';
// The users view ranks a staff member's schools by StaffSchoolAssociation createdate, which counts up
// from here in the order of FIXTURE.staffSchoolAssociations.
const STAFF_SCHOOL_CREATED = Date.parse('2026-01-15T00:00:00Z');

const D = {
  leaCategory: descriptor('LocalEducationAgencyCategoryDescriptor', 'Independent'),
  instructionalDay: descriptor('CalendarEventDescriptor', 'Instructional day'),
  makeUpDay: descriptor('CalendarEventDescriptor', 'Make-up day'),
  lateArrival: descriptor('CalendarEventDescriptor', 'Student late arrival/early dismissal'),
  holiday: descriptor('CalendarEventDescriptor', 'Holiday'),
  fall: descriptor('TermDescriptor', 'Fall Semester'),
  spring: descriptor('TermDescriptor', 'Spring Semester'),
  yearRound: descriptor('TermDescriptor', 'Year Round'),
  unmappedTerm: descriptor('TermDescriptor', 'Fall Semester', UNMAPPED),
  ninthGrade: descriptor('GradeLevelDescriptor', 'Ninth grade'),
  tenthGrade: descriptor('GradeLevelDescriptor', 'Tenth grade'),
  female: descriptor('SexDescriptor', 'Female'),
  unmappedSex: descriptor('SexDescriptor', 'Female', UNMAPPED),
  unitedStates: descriptor('CountryDescriptor', 'US'),
  texas: descriptor('StateAbbreviationDescriptor', 'TX'),
  white: descriptor('RaceDescriptor', 'White'),
  asian: descriptor('RaceDescriptor', 'Asian'),
  black: descriptor('RaceDescriptor', 'Black or African American'),
  unmappedRace: descriptor('RaceDescriptor', 'White', UNMAPPED),
  homeEmail: descriptor('ElectronicMailTypeDescriptor', 'Home/Personal'),
  workEmail: descriptor('ElectronicMailTypeDescriptor', 'Work'),
  otherEmail: descriptor('ElectronicMailTypeDescriptor', 'Other'),
  studentStateId: descriptor('StudentIdentificationSystemDescriptor', 'State'),
  studentDistrictId: descriptor('StudentIdentificationSystemDescriptor', 'District'),
  staffStateId: descriptor('StaffIdentificationSystemDescriptor', 'State'),
  staffDistrictId: descriptor('StaffIdentificationSystemDescriptor', 'District'),
  regularEducation: descriptor('ProgramAssignmentDescriptor', 'Regular Education'),
  principal: descriptor('StaffClassificationDescriptor', 'Principal'),
  teacher: descriptor('StaffClassificationDescriptor', 'Teacher'),
  counselor: descriptor('StaffClassificationDescriptor', 'Counselor'),
  superintendent: descriptor('StaffClassificationDescriptor', 'Superintendent'),
  unmappedClassification: descriptor('StaffClassificationDescriptor', 'Teacher', UNMAPPED),
  teacherOfRecord: descriptor('ClassroomPositionDescriptor', 'Teacher of Record'),
  substitute: descriptor('ClassroomPositionDescriptor', 'Substitute Teacher'),
  unmappedPosition: descriptor('ClassroomPositionDescriptor', 'Teacher of Record', UNMAPPED),
  stateAssessment: descriptor('AssessmentCategoryDescriptor', 'State assessment'),
  mathematics: descriptor('AcademicSubjectDescriptor', 'Mathematics'),
  reading: descriptor('AcademicSubjectDescriptor', 'Reading'),
  writing: descriptor('AcademicSubjectDescriptor', 'Writing'),
  // Local subject codes in mixed case and with punctuation, which locale-aware sorts order differently
  localSubjectLower: descriptor('AcademicSubjectDescriptor', 'ab', UNMAPPED),
  localSubjectUpper: descriptor('AcademicSubjectDescriptor', 'Ac', UNMAPPED),
  localSubjectHyphen: descriptor('AcademicSubjectDescriptor', 'Re-test', UNMAPPED),
  computerBased: descriptor('PlatformTypeDescriptor', 'Computer-based')
};

const FX_ASSESSMENT = 'uri://fixture.edfi-oneroster.test/Assessment';

/** { namespace, codeValue, type } of a descriptor URI such as uri://ed-fi.org/RaceDescriptor#White. */
export function parseDescriptorUri(uri) {
  const hash = uri.lastIndexOf('#');
  const namespace = uri.slice(0, hash);
  return { namespace, codeValue: uri.slice(hash + 1), type: namespace.slice(namespace.lastIndexOf('/') + 1) };
}

export const FIXTURE = {
  stateEducationAgencies: [{ id: SEA, name: 'Fixture State Education Agency' }],
  localEducationAgencies: [
    { id: LEA, name: 'Fixture Unified School District', sea: SEA, category: D.leaCategory },
    { id: CHARTER_LEA, name: 'Fixture Charter District', sea: null, category: D.leaCategory },
    { id: LEA_B, name: 'Fixture Second District', sea: SEA, category: D.leaCategory }
  ],
  educationServiceCenters: [{ id: SERVICE_CENTER, name: 'Fixture Testing Service Center' }],
  schools: [
    { id: HIGH, name: 'Fixture High School', lea: LEA },
    { id: MIDDLE, name: 'Fixture Middle School', lea: LEA },
    { id: LAB, name: 'Fixture Lab School', lea: null },
    { id: SCHOOL_B1, name: 'Fixture B1 School', lea: LEA_B }
  ],

  // Instructional days per school and year span every calendar the school has; the LEA's school year
  // takes the modal first and last day across its schools (a tie takes the earliest).
  calendarDates: [
    { school: HIGH, year: 2026, calendar: 'HS-MAIN', date: '2025-08-15', events: [D.holiday] },
    { school: HIGH, year: 2026, calendar: 'HS-MAIN', date: '2025-08-18', events: [D.instructionalDay, D.holiday] },
    { school: HIGH, year: 2026, calendar: 'HS-MAIN', date: '2026-05-29', events: [D.instructionalDay] },
    { school: HIGH, year: 2026, calendar: 'HS-MAIN', date: '2026-06-05', events: [D.holiday] },
    { school: HIGH, year: 2026, calendar: 'HS-ALT', date: '2025-08-11', events: [D.makeUpDay] },
    { school: MIDDLE, year: 2026, calendar: 'MS-MAIN', date: '2025-08-13', events: [D.instructionalDay] },
    { school: MIDDLE, year: 2026, calendar: 'MS-MAIN', date: '2026-06-02', events: [D.lateArrival] },
    { school: HIGH, year: 2025, calendar: 'HS-MAIN', date: '2024-08-19', events: [D.instructionalDay] },
    { school: HIGH, year: 2025, calendar: 'HS-MAIN', date: '2025-05-30', events: [D.instructionalDay] },
    { school: LAB, year: 2026, calendar: 'LAB', date: '2025-09-02', events: [D.instructionalDay] },
    { school: LAB, year: 2026, calendar: 'LAB', date: '2026-06-12', events: [D.instructionalDay] }
  ],
  sessions: [
    // mixed case: session sourcedIds keep the name as is, class sourcedIds lower-case it
    { key: 'hs-fall-2026', school: HIGH, year: 2026, name: 'FALL Semester 2025', term: D.fall, begin: '2025-08-11', end: '2025-12-19', days: 82 },
    { key: 'hs-spring-2026', school: HIGH, year: 2026, name: 'Spring Semester 2026', term: D.spring, begin: '2026-01-05', end: '2026-05-29', days: 95, lastModified: '2026-02-02T09:30:00Z' },
    // unmapped term: no academic session of its own, but the latest change to the LEA's 2026 sessions
    { key: 'hs-unmapped-2026', school: HIGH, year: 2026, name: 'Fixture Term 2026', term: D.unmappedTerm, begin: '2025-08-11', end: '2026-05-29', days: 177, lastModified: '2026-02-05T12:00:00Z' },
    { key: 'ms-fall-2026', school: MIDDLE, year: 2026, name: 'FALL Semester 2025', term: D.fall, begin: '2025-08-13', end: '2025-12-19', days: 80 },
    { key: 'hs-fall-2025', school: HIGH, year: 2025, name: 'Fall Semester 2024', term: D.fall, begin: '2024-08-19', end: '2024-12-20', days: 84, lastModified: '2025-01-10T10:00:00Z' },
    { key: 'lab-year-2026', school: LAB, year: 2026, name: 'Full Year 2026', term: D.yearRound, begin: '2025-09-02', end: '2026-06-12', days: 175 }
  ],
  courses: [
    { key: 'lea-algebra', org: LEA, code: 'ALG-1', title: 'Algebra I' },
    { key: 'school-biology', org: HIGH, code: 'BIO-1', title: 'Biology' },
    { key: 'state-cs', org: SEA, code: 'CS-1', title: 'Computer Science Principles' },
    { key: 'charter-algebra', org: CHARTER_LEA, code: 'ALG-1', title: 'Algebra I (Charter)' },
    { key: 'lab-art', org: LAB, code: 'ART-1', title: 'Studio Art' }
  ],
  // An offering's school is its session's school.
  courseOfferings: [
    { key: 'algebra-2026', localCode: 'Alg-1A', session: 'hs-fall-2026', course: 'lea-algebra', title: 'Algebra I, Block Schedule' },
    { key: 'algebra-2025', localCode: 'Alg-1A', session: 'hs-fall-2025', course: 'lea-algebra', title: null },
    { key: 'biology-2026', localCode: 'BIO-1', session: 'hs-spring-2026', course: 'school-biology', title: 'Biology' },
    { key: 'cs-2026', localCode: 'CS-1', session: 'ms-fall-2026', course: 'state-cs', title: 'CS Principles' },
    { key: 'art-2026', localCode: 'ART-1', session: 'lab-year-2026', course: 'lab-art', title: 'Studio Art' }
  ],
  sections: [
    { key: 'algebra-2026', offering: 'algebra-2026', id: 'Sec-01', room: 'Room 101', periods: ['Period 2', 'Period 1'] },
    { key: 'algebra-2025', offering: 'algebra-2025', id: 'Sec-01' },
    { key: 'biology-2026', offering: 'biology-2026', id: 'BIO-1-01', periods: ['Period 3'] },
    { key: 'cs-2026', offering: 'cs-2026', id: 'CS-01' },
    { key: 'art-2026', offering: 'art-2026', id: 'ART-01' }
  ],

  students: [
    { uniqueId: 'FX-STU-1', firstName: 'Ana', lastName: 'Alvarez', middleName: 'Beatriz', preferredFirstName: 'Annie', birthDate: '2010-03-04', sex: D.female, country: D.unitedStates, state: D.texas, city: 'Austin' },
    { uniqueId: 'FX-STU-2', firstName: 'Ben', lastName: 'Brown', preferredLastName: 'Browne', birthDate: '2010-07-08', sex: D.unmappedSex },
    { uniqueId: 'FX-STU-3', firstName: 'Cara', lastName: 'Chen', birthDate: '2011-01-15' },
    { uniqueId: 'FX-STU-4', firstName: 'Dev', lastName: 'Diaz', birthDate: '2010-11-30' },
    { uniqueId: 'FX-STU-5', firstName: 'Eve', lastName: 'Evans', birthDate: '2012-02-29' },
    { uniqueId: 'FX-STU-6', firstName: 'Fay', lastName: 'Fox', birthDate: '2010-05-05' },
    { uniqueId: 'FX-STU-7', firstName: 'Gus', lastName: 'Gray', birthDate: '2010-06-06' }
  ],
  studentSchoolAssociations: [
    // FX-STU-1: two schools, no primary flag; the later entry is primary
    { student: 'FX-STU-1', school: HIGH, entryDate: '2024-08-19', exitDate: '2025-06-01', grade: D.ninthGrade },
    { student: 'FX-STU-1', school: MIDDLE, entryDate: '2025-08-11', grade: D.tenthGrade },
    // FX-STU-2: the primary flag beats the later entry
    { student: 'FX-STU-2', school: HIGH, entryDate: '2024-08-19', primary: true, grade: D.ninthGrade },
    { student: 'FX-STU-2', school: MIDDLE, entryDate: '2025-01-06', primary: false, grade: D.ninthGrade },
    // FX-STU-3: re-enrolled at one school; one user row, one role, the latest grade
    { student: 'FX-STU-3', school: HIGH, entryDate: '2024-08-19', exitDate: '2024-12-20', grade: D.ninthGrade },
    { student: 'FX-STU-3', school: HIGH, entryDate: '2025-01-06', grade: D.tenthGrade },
    // FX-STU-4: same entry date at two schools; the lower schoolId is primary, the higher grade code wins
    { student: 'FX-STU-4', school: HIGH, entryDate: '2025-08-11', grade: D.ninthGrade },
    { student: 'FX-STU-4', school: MIDDLE, entryDate: '2025-08-11', grade: D.tenthGrade },
    // FX-STU-5: no school
    // FX-STU-6: district B only; FX-STU-7: one school in each district
    { student: 'FX-STU-6', school: SCHOOL_B1, entryDate: '2025-08-11', grade: D.tenthGrade },
    { student: 'FX-STU-7', school: HIGH, entryDate: '2025-08-11', grade: D.tenthGrade },
    { student: 'FX-STU-7', school: SCHOOL_B1, entryDate: '2025-08-12', grade: D.tenthGrade }
  ],
  studentEducationOrganizationAssociations: [
    {
      student: 'FX-STU-1', org: HIGH, hispanic: false, races: [D.asian],
      emails: [
        { type: D.homeEmail, address: 'ana.home@example.com', doNotPublish: true, primary: true },
        { type: D.workEmail, address: 'ana.work@example.com', doNotPublish: false }
      ],
      ids: [{ system: D.studentStateId, code: 'ST-1001' }, { system: D.studentDistrictId, code: 'GB-1001' }]
    },
    // LEA-level: races and ethnicity count, the id never reaches userIds
    { student: 'FX-STU-1', org: LEA, hispanic: true, races: [D.white, D.black], ids: [{ system: D.studentStateId, code: 'ST-LEA-1001' }], lastModified: '2026-02-03T08:00:00Z' },
    { student: 'FX-STU-2', org: HIGH, hispanic: null, races: [D.unmappedRace], emails: [{ type: D.homeEmail, address: 'ben.home@example.com', doNotPublish: true }] },
    { student: 'FX-STU-3', org: HIGH, hispanic: false, races: [D.white] },
    // a school the student isn't enrolled at still supplies the e-mail and the latest change
    { student: 'FX-STU-3', org: MIDDLE, hispanic: false, races: [D.white], emails: [{ type: D.otherEmail, address: 'cara.other@example.com', doNotPublish: null }], lastModified: '2026-02-04T08:00:00Z' },
    {
      student: 'FX-STU-4', org: HIGH, hispanic: true,
      emails: [
        { type: D.otherEmail, address: 'dev.other@example.com', doNotPublish: false },
        { type: D.homeEmail, address: 'dev.home@example.com', doNotPublish: false }
      ],
      ids: [{ system: D.studentDistrictId, code: 'GB-1004' }]
    },
    // assessment registrations reference these
    { student: 'FX-STU-6', org: LEA_B, hispanic: false },
    { student: 'FX-STU-7', org: LEA, hispanic: false }
  ],
  studentSectionAssociations: [
    { student: 'FX-STU-1', section: 'algebra-2026', begin: '2025-08-11' },
    { student: 'FX-STU-1', section: 'cs-2026', begin: '2025-08-11', end: '2025-12-19' },
    { student: 'FX-STU-3', section: 'algebra-2025', begin: '2024-08-19', end: '2024-12-20' },
    { student: 'FX-STU-3', section: 'algebra-2026', begin: '2025-08-11' },
    { student: 'FX-STU-4', section: 'biology-2026', begin: '2026-01-05' }
  ],

  staff: [
    {
      uniqueId: 'FX-STA-1', firstName: 'Tom', lastName: 'Taylor', middleName: 'Lee',
      ids: [{ system: D.staffStateId, code: 'STF-1' }, { system: D.staffDistrictId, code: 'GB-T1' }],
      emails: [
        { type: D.workEmail, address: 'tom.work@example.com', doNotPublish: true },
        { type: D.homeEmail, address: 'tom.home@example.com', doNotPublish: false }
      ]
    },
    { uniqueId: 'FX-STA-2', firstName: 'Una', lastName: 'Underwood', preferredFirstName: 'Uno', emails: [{ type: D.homeEmail, address: 'una.home@example.com' }] },
    { uniqueId: 'FX-STA-3', firstName: 'Vic', lastName: 'Vance', emails: [{ type: D.workEmail, address: 'vic at example', doNotPublish: null }] },
    { uniqueId: 'FX-STA-4', firstName: 'Wes', lastName: 'West' },
    { uniqueId: 'FX-STA-5', firstName: 'Xia', lastName: 'Xu' },
    { uniqueId: 'FX-STA-6', firstName: 'Yan', lastName: 'Young' }
  ],
  // In creation order: a staff member's latest school is primary.
  staffSchoolAssociations: [
    { staff: 'FX-STA-1', school: HIGH },
    { staff: 'FX-STA-1', school: MIDDLE },
    { staff: 'FX-STA-2', school: HIGH },
    { staff: 'FX-STA-3', school: MIDDLE },
    { staff: 'FX-STA-3', school: HIGH },
    { staff: 'FX-STA-5', school: LAB },
    // FX-STA-6: a role per school (below); LAB, the latest, is primary
    { staff: 'FX-STA-6', school: HIGH },
    { staff: 'FX-STA-6', school: MIDDLE },
    { staff: 'FX-STA-6', school: LAB }
  ],
  staffAssignments: [
    // a school-level classification wins over the LEA-level one at that school only
    { staff: 'FX-STA-1', org: HIGH, classification: D.principal, begin: '2025-07-01' },
    { staff: 'FX-STA-1', org: LEA, classification: D.teacher, begin: '2025-07-01' },
    { staff: 'FX-STA-2', org: HIGH, classification: D.unmappedClassification, begin: '2025-07-01' },
    { staff: 'FX-STA-4', org: LEA, classification: D.counselor, begin: '2025-07-01' },
    { staff: 'FX-STA-5', org: LAB, classification: D.counselor, begin: '2025-07-01' },
    // FX-STA-6, each school its own role: HIGH teacher (the mapped one of two assignments, and not the
    // LEA's districtAdministrator, which sorts lower), MIDDLE counselor, LAB (no assignment, no section,
    // no LEA) the staff member's overall role, counselor
    { staff: 'FX-STA-6', org: HIGH, classification: D.teacher, begin: '2025-07-01' },
    { staff: 'FX-STA-6', org: HIGH, classification: D.unmappedClassification, begin: '2025-07-01' },
    { staff: 'FX-STA-6', org: MIDDLE, classification: D.counselor, begin: '2025-07-01' },
    { staff: 'FX-STA-6', org: LEA, classification: D.superintendent, begin: '2025-07-01' }
  ],
  staffContacts: [
    { staff: 'FX-STA-2', org: HIGH, title: 'Work', address: 'una.work@example.com' },
    { staff: 'FX-STA-4', org: LEA, title: 'Other', address: 'wes@example.com' }
  ],
  staffSectionAssociations: [
    { staff: 'FX-STA-1', section: 'algebra-2026', position: D.teacherOfRecord, begin: '2025-08-11' },
    { staff: 'FX-STA-1', section: 'cs-2026', position: D.unmappedPosition, begin: '2025-08-11' },
    { staff: 'FX-STA-2', section: 'biology-2026', position: D.substitute, begin: '2026-01-05', end: '2026-03-01' },
    { staff: 'FX-STA-5', section: 'art-2026', position: D.teacherOfRecord, begin: '2025-09-02' }
  ],

  contacts: [
    {
      uniqueId: 'FX-CON-1', firstName: 'Pat', lastName: 'Parker',
      emails: [
        { type: D.homeEmail, address: 'zed@example.com', primary: true, doNotPublish: false },
        { type: D.workEmail, address: 'amy@example.com', primary: true, doNotPublish: true },
        { type: D.otherEmail, address: 'bob@example.com', primary: false, doNotPublish: false },
        { type: D.workEmail, address: 'kim@example.com', primary: true, doNotPublish: false }
      ]
    },
    {
      // a null indicator excludes the address on both sides of the filter
      uniqueId: 'FX-CON-2', firstName: 'Quinn', lastName: 'Quill',
      emails: [
        { type: D.homeEmail, address: 'quinn@example.com', primary: null, doNotPublish: false },
        { type: D.workEmail, address: 'quinn.work@example.com', primary: true, doNotPublish: null }
      ]
    },
    { uniqueId: 'FX-CON-3', firstName: 'Rae', lastName: 'Ross' },
    { uniqueId: 'FX-CON-4', firstName: 'Sam', lastName: 'Stone' }
  ],
  studentContactAssociations: [
    { contact: 'FX-CON-1', student: 'FX-STU-1' },
    { contact: 'FX-CON-1', student: 'FX-STU-4' },
    { contact: 'FX-CON-2', student: 'FX-STU-2' },
    { contact: 'FX-CON-4', student: 'FX-STU-5' }
  ],

  // Assessment registration. Keys are natural keys; offerings name their assessment by key.
  assessments: [
    // no defining org: visible to every caller; several subjects and grades
    {
      key: 'math', namespace: FX_ASSESSMENT, identifier: 'FX-Math', title: 'Fixture Mathematics', version: 2,
      category: D.stateAssessment, subjects: [D.reading, D.mathematics], grades: [D.tenthGrade, D.ninthGrade],
      family: 'Fixture Family', form: 'Form A', revisionDate: '2025-07-01', adaptive: true
    },
    // defined by an organization OneRoster doesn't publish: no org reference, id in metadata
    { key: 'science', namespace: FX_ASSESSMENT, identifier: 'FX-Science', title: 'Fixture Science', definingOrg: SERVICE_CENTER },
    // defined by district B, never offered: visible up and down district B only
    { key: 'writing', namespace: FX_ASSESSMENT, identifier: 'FX-Writing', title: 'Fixture Writing', definingOrg: LEA_B, subjects: [D.writing] },
    // these two keys collide when lower-cased parts are joined with '-' (sourcedId 953301f4...)
    { key: 'collision-a', namespace: 'uri://example.org/Assessment', identifier: 'TEST-PART1', title: 'Collision A' },
    { key: 'collision-b', namespace: 'uri://example.org/Assessment-TEST', identifier: 'PART1', title: 'Collision B' },
    // backslash, pipe, hyphen, mixed case and a non-ASCII character; a title that looks like JSON
    { key: 'escapes', namespace: FX_ASSESSMENT, identifier: 'Esc\\Back|Pipe-Ñu', title: '[Pilot]' },
    // local subject codes: listed by code point, the same on every engine and locale
    { key: 'order', namespace: FX_ASSESSMENT, identifier: 'FX-Order', title: 'Fixture Order', subjects: [D.localSubjectLower, D.localSubjectHyphen, D.localSubjectUpper] },
    // defined and offered (O5) only by the service center: nobody reaches it, not even a caller who
    // reaches every published organization
    { key: 'vendor', namespace: FX_ASSESSMENT, identifier: 'FX-Vendor-Pilot', title: 'Fixture Vendor Pilot', definingOrg: SERVICE_CENTER }
  ],
  assessmentAdministrations: [
    // O1: assigned by the state; several windows, the last open-ended; participation changed later
    {
      key: 'O1', assessment: 'math', assigning: SEA, identifier: 'Spring Window|A',
      periods: [{ begin: '2026-04-01', end: '2026-04-02' }, { begin: '2026-03-01', end: '2026-03-05' }, { begin: '2026-05-01', end: null }],
      participating: [{ org: LEA_B, lastModified: '2026-02-06T10:00:00Z' }, { org: LEA }]
    },
    // O2: assigned by district A, no windows; only HIGH takes part, so MIDDLE doesn't see it
    { key: 'O2', assessment: 'math', assigning: LEA, identifier: 'District Retest', periods: [], participating: [{ org: HIGH }] },
    // O3: assigned by the service center, no participation; reachable only through its registration school
    { key: 'O3', assessment: 'science', assigning: SERVICE_CENTER, identifier: 'Vendor Sitting', periods: [{ begin: '2026-02-10', end: '2026-02-10' }], participating: [] },
    // O4: assigned by district B with district A taking part; no registrations. District B's own
    // school doesn't see it: going up, the assigning organization counts only without participants.
    // Two closed windows: the offering runs from the first start to the last end
    {
      key: 'O4', assessment: 'math', assigning: LEA_B, identifier: 'B Sitting',
      periods: [{ begin: '2026-04-10', end: '2026-04-12' }, { begin: '2026-03-15', end: '2026-03-20' }], participating: [{ org: LEA }]
    },
    // O5: the service center's own sitting, with no participation or registrations
    { key: 'O5', assessment: 'vendor', assigning: SERVICE_CENTER, identifier: 'Vendor Pilot', periods: [], participating: [] }
  ],
  studentAssessmentRegistrations: [
    { administration: 'O1', student: 'FX-STU-1', school: HIGH, org: LEA, grade: D.tenthGrade, platform: D.computerBased, lastModified: '2026-02-07T09:00:00Z' },
    { administration: 'O1', student: 'FX-STU-6', school: SCHOOL_B1, org: LEA_B },
    { administration: 'O2', student: 'FX-STU-1', school: HIGH, org: LEA },
    // the testing organization (district A) must not widen access; the reporting one isn't published
    { administration: 'O3', student: 'FX-STU-6', school: SCHOOL_B1, org: LEA_B, testingOrg: LEA, reportingOrg: SERVICE_CENTER },
    // FX-STU-7 is at a district B school too, but registered through district A: district B can't see it
    { administration: 'O1', student: 'FX-STU-7', school: HIGH, org: LEA }
  ]
};

/**
 * Pairs of records whose keys differ only in letter case, so each pair shares a sourcedId. Not part of
 * FIXTURE: only a case-sensitive database (PostgreSQL) can hold both. Each caller must see only the
 * record of its own organizations.
 */
export const CASE_PAIRS = {
  assessments: [
    { key: 'case-b', namespace: FX_ASSESSMENT, identifier: 'FX-Case', title: 'Fixture Case B', definingOrg: LEA_B },
    { key: 'case-a', namespace: FX_ASSESSMENT, identifier: 'FX-CASE', title: 'Fixture Case A', definingOrg: LEA }
  ],
  assessmentAdministrations: [
    { key: 'case-high', assessment: 'math', assigning: LEA, identifier: 'Retest', periods: [], participating: [{ org: HIGH }] },
    { key: 'case-middle', assessment: 'math', assigning: LEA, identifier: 'RETEST', periods: [], participating: [{ org: MIDDLE }] }
  ]
};

/** The identifiers of CASE_PAIRS each caller sees. */
export const CASE_PAIR_VISIBILITY = {
  [SEA]: { assessments: ['FX-CASE', 'FX-Case'], assessmentofferings: ['RETEST', 'Retest'] },
  [LEA]: { assessments: ['FX-CASE'], assessmentofferings: ['RETEST', 'Retest'] },
  [LEA_B]: { assessments: ['FX-Case'], assessmentofferings: [] },
  [HIGH]: { assessments: ['FX-CASE'], assessmentofferings: ['Retest'] },
  [MIDDLE]: { assessments: ['FX-CASE'], assessmentofferings: ['RETEST'] },
  [SCHOOL_B1]: { assessments: ['FX-Case'], assessmentofferings: [] }
};

/** Every descriptor URI the fixture and the writers use. */
export function fixtureDescriptors(fixture = FIXTURE) {
  const uris = new Set([D.regularEducation]);
  const walk = value => {
    if (typeof value === 'string' && value.includes('Descriptor#')) uris.add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(fixture);
  return [...uris].sort();
}

// --- Writer --------------------------------------------------------------------------------------
// Returns [{ table, values }] in load order. A descriptor value is { $descriptor: uri }, which the loader
// resolves to the database's id. alloc() returns unused ids.

const descriptorValue = uri => (uri == null ? null : { $descriptor: uri });
const byKey = (records, field = 'key') => new Map(records.map(record => [record[field], record]));

function sectionIdentity(fixture) {
  const sessions = byKey(fixture.sessions);
  const offerings = byKey(fixture.courseOfferings);
  const sections = byKey(fixture.sections);
  return key => {
    const section = sections.get(key);
    const offering = offerings.get(section.offering);
    const session = sessions.get(offering.session);
    return { localCourseCode: offering.localCode, schoolId: session.school, schoolYear: session.year, sessionName: session.name, sectionIdentifier: section.id };
  };
}

export function toOdsRows(fixture, alloc) {
  const rows = [];
  const add = (table, values) => rows.push({ table: `edfi.${table}`, values });
  const audit = record => ({ createdate: record.lastModified ?? LAST_MODIFIED, lastmodifieddate: record.lastModified ?? LAST_MODIFIED });
  const d = descriptorValue;
  const sessions = byKey(fixture.sessions);
  const courses = byKey(fixture.courses);
  const section = sectionIdentity(fixture);
  const sectionKey = key => {
    const s = section(key);
    return { localcoursecode: s.localCourseCode, schoolid: s.schoolId, schoolyear: s.schoolYear, sessionname: s.sessionName, sectionidentifier: s.sectionIdentifier };
  };
  const usi = { student: new Map(), staff: new Map(), contact: new Map() };

  const educationOrganization = (org, discriminator) =>
    add('educationorganization', { educationorganizationid: org.id, nameofinstitution: org.name, discriminator, ...audit(org) });
  for (const sea of fixture.stateEducationAgencies) {
    educationOrganization(sea, 'edfi.StateEducationAgency');
    add('stateeducationagency', { stateeducationagencyid: sea.id });
  }
  for (const lea of fixture.localEducationAgencies) {
    educationOrganization(lea, 'edfi.LocalEducationAgency');
    add('localeducationagency', { localeducationagencyid: lea.id, stateeducationagencyid: lea.sea, localeducationagencycategorydescriptorid: d(lea.category) });
  }
  for (const school of fixture.schools) {
    educationOrganization(school, 'edfi.School');
    add('school', { schoolid: school.id, localeducationagencyid: school.lea });
  }
  for (const center of fixture.educationServiceCenters ?? []) {
    educationOrganization(center, 'edfi.EducationServiceCenter');
    add('educationservicecenter', { educationservicecenterid: center.id });
  }

  for (const day of fixture.calendarDates) {
    const key = { calendarcode: day.calendar, date: day.date, schoolid: day.school, schoolyear: day.year };
    add('calendardate', { ...key, ...audit(day) });
    for (const event of day.events) add('calendardatecalendarevent', { ...key, calendareventdescriptorid: d(event) });
  }
  for (const session of fixture.sessions) {
    add('session', {
      schoolid: session.school, schoolyear: session.year, sessionname: session.name, termdescriptorid: d(session.term),
      begindate: session.begin, enddate: session.end, totalinstructionaldays: session.days, ...audit(session)
    });
  }
  for (const course of fixture.courses) {
    add('course', { coursecode: course.code, educationorganizationid: course.org, coursetitle: course.title, numberofparts: 1, ...audit(course) });
  }
  for (const offering of fixture.courseOfferings) {
    const session = sessions.get(offering.session);
    const course = courses.get(offering.course);
    add('courseoffering', {
      localcoursecode: offering.localCode, schoolid: session.school, schoolyear: session.year, sessionname: session.name,
      coursecode: course.code, educationorganizationid: course.org, localcoursetitle: offering.title, ...audit(offering)
    });
  }
  for (const s of fixture.sections) {
    const key = sectionKey(s.key);
    add('section', {
      ...key, locationclassroomidentificationcode: s.room ?? null, locationschoolid: s.room ? key.schoolid : null, ...audit(s)
    });
    for (const period of s.periods ?? []) add('sectionclassperiod', { ...key, classperiodname: period });
  }

  for (const student of fixture.students) {
    usi.student.set(student.uniqueId, alloc());
    add('student', {
      studentusi: usi.student.get(student.uniqueId), studentuniqueid: student.uniqueId,
      firstname: student.firstName, lastsurname: student.lastName, middlename: student.middleName ?? null,
      preferredfirstname: student.preferredFirstName ?? null, preferredlastsurname: student.preferredLastName ?? null,
      birthdate: student.birthDate, birthsexdescriptorid: d(student.sex), birthcountrydescriptorid: d(student.country),
      birthstateabbreviationdescriptorid: d(student.state), birthcity: student.city ?? null, ...audit(student)
    });
  }
  for (const ssa of fixture.studentSchoolAssociations) {
    add('studentschoolassociation', {
      studentusi: usi.student.get(ssa.student), schoolid: ssa.school, entrydate: ssa.entryDate, exitwithdrawdate: ssa.exitDate ?? null,
      primaryschool: ssa.primary ?? null, entrygradeleveldescriptorid: d(ssa.grade), ...audit(ssa)
    });
  }
  for (const seoa of fixture.studentEducationOrganizationAssociations) {
    const key = { educationorganizationid: seoa.org, studentusi: usi.student.get(seoa.student) };
    add('studenteducationorganizationassociation', { ...key, hispaniclatinoethnicity: seoa.hispanic, ...audit(seoa) });
    for (const race of seoa.races ?? []) add('studenteducationorganizationassociationrace', { ...key, racedescriptorid: d(race) });
    for (const email of seoa.emails ?? []) {
      add('studenteducationorganizationassociationelectronicmail', {
        ...key, electronicmailaddress: email.address, electronicmailtypedescriptorid: d(email.type),
        donotpublishindicator: email.doNotPublish ?? null, primaryemailaddressindicator: email.primary ?? null
      });
    }
    for (const id of seoa.ids ?? []) {
      add('studenteducationorganizationassociationstudentidentifica_c15030', {
        ...key, assigningorganizationidentificationcode: 'FX', studentidentificationsystemdescriptorid: d(id.system), identificationcode: id.code
      });
    }
  }
  for (const ssa of fixture.studentSectionAssociations) {
    add('studentsectionassociation', {
      ...sectionKey(ssa.section), studentusi: usi.student.get(ssa.student), begindate: ssa.begin, enddate: ssa.end ?? null, ...audit(ssa)
    });
  }

  for (const staff of fixture.staff) {
    usi.staff.set(staff.uniqueId, alloc());
    const staffusi = usi.staff.get(staff.uniqueId);
    add('staff', {
      staffusi, staffuniqueid: staff.uniqueId, firstname: staff.firstName, lastsurname: staff.lastName,
      middlename: staff.middleName ?? null, preferredfirstname: staff.preferredFirstName ?? null,
      preferredlastsurname: staff.preferredLastName ?? null, ...audit(staff)
    });
    for (const id of staff.ids ?? []) {
      add('staffidentificationcode', { staffusi, staffidentificationsystemdescriptorid: d(id.system), identificationcode: id.code });
    }
    for (const email of staff.emails ?? []) {
      add('staffelectronicmail', {
        staffusi, electronicmailaddress: email.address, electronicmailtypedescriptorid: d(email.type),
        donotpublishindicator: email.doNotPublish ?? null, primaryemailaddressindicator: email.primary ?? null
      });
    }
  }
  fixture.staffSchoolAssociations.forEach((ssa, index) => {
    add('staffschoolassociation', {
      staffusi: usi.staff.get(ssa.staff), schoolid: ssa.school, programassignmentdescriptorid: d(D.regularEducation),
      createdate: new Date(STAFF_SCHOOL_CREATED + index * 1000).toISOString(), lastmodifieddate: LAST_MODIFIED
    });
  });
  for (const assignment of fixture.staffAssignments) {
    add('staffeducationorganizationassignmentassociation', {
      staffusi: usi.staff.get(assignment.staff), educationorganizationid: assignment.org,
      staffclassificationdescriptorid: d(assignment.classification), begindate: assignment.begin, ...audit(assignment)
    });
  }
  for (const contact of fixture.staffContacts) {
    add('staffeducationorganizationcontactassociation', {
      staffusi: usi.staff.get(contact.staff), educationorganizationid: contact.org, contacttitle: contact.title,
      electronicmailaddress: contact.address, ...audit(contact)
    });
  }
  for (const ssa of fixture.staffSectionAssociations) {
    add('staffsectionassociation', {
      ...sectionKey(ssa.section), staffusi: usi.staff.get(ssa.staff), classroompositiondescriptorid: d(ssa.position),
      begindate: ssa.begin, enddate: ssa.end ?? null, ...audit(ssa)
    });
  }

  for (const contact of fixture.contacts) {
    usi.contact.set(contact.uniqueId, alloc());
    const contactusi = usi.contact.get(contact.uniqueId);
    add('contact', {
      contactusi, contactuniqueid: contact.uniqueId, firstname: contact.firstName, lastsurname: contact.lastName,
      middlename: contact.middleName ?? null, preferredfirstname: contact.preferredFirstName ?? null,
      preferredlastsurname: contact.preferredLastName ?? null, ...audit(contact)
    });
    for (const email of contact.emails ?? []) {
      add('contactelectronicmail', {
        contactusi, electronicmailaddress: email.address, electronicmailtypedescriptorid: d(email.type),
        donotpublishindicator: email.doNotPublish ?? null, primaryemailaddressindicator: email.primary ?? null
      });
    }
  }
  for (const sca of fixture.studentContactAssociations) {
    add('studentcontactassociation', { contactusi: usi.contact.get(sca.contact), studentusi: usi.student.get(sca.student), ...audit(sca) });
  }

  const assessments = byKey(fixture.assessments ?? []);
  const administrations = byKey(fixture.assessmentAdministrations ?? []);
  for (const a of fixture.assessments ?? []) {
    const key = { namespace: a.namespace, assessmentidentifier: a.identifier };
    add('assessment', {
      ...key, assessmenttitle: a.title, assessmentversion: a.version ?? null, assessmentcategorydescriptorid: d(a.category),
      educationorganizationid: a.definingOrg ?? null, assessmentfamily: a.family ?? null, assessmentform: a.form ?? null,
      revisiondate: a.revisionDate ?? null, adaptiveassessment: a.adaptive ?? null, ...audit(a)
    });
    for (const subject of a.subjects ?? []) add('assessmentacademicsubject', { ...key, academicsubjectdescriptorid: d(subject) });
    for (const grade of a.grades ?? []) add('assessmentassessedgradelevel', { ...key, gradeleveldescriptorid: d(grade) });
  }
  const administrationKey = key => {
    const aa = administrations.get(key);
    const a = assessments.get(aa.assessment);
    return { namespace: a.namespace, assessmentidentifier: a.identifier, assigningeducationorganizationid: aa.assigning, administrationidentifier: aa.identifier };
  };
  for (const aa of fixture.assessmentAdministrations ?? []) {
    const key = administrationKey(aa.key);
    add('assessmentadministration', { ...key, ...audit(aa) });
    for (const period of aa.periods) add('assessmentadministrationperiod', { ...key, begindate: period.begin, enddate: period.end });
    for (const p of aa.participating) add('assessmentadministrationparticipation', { ...key, participatingeducationorganizationid: p.org, ...audit(p) });
  }
  for (const r of fixture.studentAssessmentRegistrations ?? []) {
    const ssa = fixture.studentSchoolAssociations.find(candidate => candidate.student === r.student && candidate.school === r.school);
    add('studentassessmentregistration', {
      ...administrationKey(r.administration), educationorganizationid: r.org, studentusi: usi.student.get(r.student),
      schoolid: r.school, entrydate: ssa.entryDate, assessmentgradeleveldescriptorid: d(r.grade), platformtypedescriptorid: d(r.platform),
      testingeducationorganizationid: r.testingOrg ?? null, reportingeducationorganizationid: r.reportingOrg ?? null, ...audit(r)
    });
  }

  return rows;
}

/**
 * The ed-org hierarchy rows the triggers would write for the fixture's organizations (the load runs with
 * triggers off): each organization to itself, and each SEA and LEA to everything under it. The
 * views don't read them; the authorization filters do.
 */
export function hierarchyPairs(fixture = FIXTURE) {
  const pairs = [];
  const leasOf = sea => fixture.localEducationAgencies.filter(lea => lea.sea === sea).map(lea => lea.id);
  const schoolsOf = lea => fixture.schools.filter(school => school.lea === lea).map(school => school.id);
  for (const org of [...fixture.stateEducationAgencies, ...fixture.localEducationAgencies, ...fixture.schools, ...(fixture.educationServiceCenters ?? [])]) {
    pairs.push([org.id, org.id]);
  }
  for (const sea of fixture.stateEducationAgencies) {
    for (const lea of leasOf(sea.id)) {
      pairs.push([sea.id, lea]);
      for (const school of schoolsOf(lea)) pairs.push([sea.id, school]);
    }
  }
  for (const lea of fixture.localEducationAgencies) {
    for (const school of schoolsOf(lea.id)) pairs.push([lea.id, school]);
  }
  return pairs;
}

export const toOdsHierarchyRows = (fixture = FIXTURE) => hierarchyPairs(fixture).map(([source, target]) => ({
  table: 'auth.educationorganizationidtoeducationorganizationid',
  values: { sourceeducationorganizationid: source, targeteducationorganizationid: target }
}));

// --- Expected view rows  ------------------------------------------------------

export const md5 = text => crypto.createHash('md5').update(text).digest('hex');
const orgRef = id => ({ href: `/orgs/${md5(String(id))}`, sourcedId: md5(String(id)), type: 'org' });
const userRef = key => ({ href: `/users/${md5(key)}`, sourcedId: md5(key), type: 'user' });
// A null role leaves the key out, as both platforms write it.
const role = (roleType, roleName, school) =>
  (roleName === null ? { roleType, org: orgRef(school) } : { roleType, role: roleName, org: orgRef(school) });
const at = iso => new Date(iso);


// Assessment rostering sourcedIds: key parts lower-cased, '\\' and '|' escaped, joined with '|'
const k = text => text.toLowerCase().replaceAll('\\', '\\\\').replaceAll('|', '\\|');
export const assessmentId = (namespace, identifier) => md5(`${k(namespace)}|${k(identifier)}`);
export const offeringId = (namespace, identifier, assigning, administration) =>
  md5(`${k(namespace)}|${k(identifier)}|${assigning}|${k(administration)}`);
export const assessmentEnrollmentId = (namespace, identifier, assigning, administration, org, student) =>
  md5(`${k(namespace)}|${k(identifier)}|${assigning}|${k(administration)}|${org}|${k(student)}`);

const MATH = assessmentId(FX_ASSESSMENT, 'FX-Math');
const SCIENCE = assessmentId(FX_ASSESSMENT, 'FX-Science');
const WRITING = assessmentId(FX_ASSESSMENT, 'FX-Writing');
const COLLISION_A = assessmentId('uri://example.org/Assessment', 'TEST-PART1');
const COLLISION_B = assessmentId('uri://example.org/Assessment-TEST', 'PART1');
const ESCAPES = assessmentId(FX_ASSESSMENT, 'Esc\\Back|Pipe-Ñu');
const ORDER = assessmentId(FX_ASSESSMENT, 'FX-Order');
const VENDOR = assessmentId(FX_ASSESSMENT, 'FX-Vendor-Pilot');
const O1 = offeringId(FX_ASSESSMENT, 'FX-Math', SEA, 'Spring Window|A');
const O2 = offeringId(FX_ASSESSMENT, 'FX-Math', LEA, 'District Retest');
const O3 = offeringId(FX_ASSESSMENT, 'FX-Science', SERVICE_CENTER, 'Vendor Sitting');
const O4 = offeringId(FX_ASSESSMENT, 'FX-Math', LEA_B, 'B Sitting');
const O5 = offeringId(FX_ASSESSMENT, 'FX-Vendor-Pilot', SERVICE_CENTER, 'Vendor Pilot');
const R1 = assessmentEnrollmentId(FX_ASSESSMENT, 'FX-Math', SEA, 'Spring Window|A', LEA, 'FX-STU-1');
const R2 = assessmentEnrollmentId(FX_ASSESSMENT, 'FX-Math', SEA, 'Spring Window|A', LEA_B, 'FX-STU-6');
const R3 = assessmentEnrollmentId(FX_ASSESSMENT, 'FX-Math', LEA, 'District Retest', LEA, 'FX-STU-1');
const R4 = assessmentEnrollmentId(FX_ASSESSMENT, 'FX-Science', SERVICE_CENTER, 'Vendor Sitting', LEA_B, 'FX-STU-6');
const R5 = assessmentEnrollmentId(FX_ASSESSMENT, 'FX-Math', SEA, 'Spring Window|A', LEA, 'FX-STU-7');
const assessmentRef = id => ({ href: `/assessments/${id}`, sourcedId: id, type: 'assessment' });
// A link from an assessment view to a rostering record: the rostering service has its own base path,
// two levels up from the assessment one
const ROSTERING = '/../../rostering/v1p2';
const rosterOrgRef = id => ({ ...orgRef(id), href: `${ROSTERING}${orgRef(id).href}` });
const rosterUserRef = key => ({ ...userRef(key), href: `${ROSTERING}${userRef(key).href}` });
// assessmentauthorgs rows have a row key, not a OneRoster id
const authOrgId = (assessment, offering, org, orgRole) => md5(`${assessment}|${offering ?? ''}|${org}|${orgRole}`);
const offeringRef = id => ({ href: `/assessmentOfferings/${id}`, sourcedId: id, type: 'assessmentOffering' });

/** The ODS rows of CASE_PAIRS alone, for a database that already holds FIXTURE. */
export function toCasePairRows(alloc) {
  const identifiers = new Set([...CASE_PAIRS.assessments, ...CASE_PAIRS.assessmentAdministrations].map(record => record.identifier));
  const combined = {
    ...FIXTURE,
    assessments: [...FIXTURE.assessments, ...CASE_PAIRS.assessments],
    assessmentAdministrations: [...FIXTURE.assessmentAdministrations, ...CASE_PAIRS.assessmentAdministrations]
  };
  return toOdsRows(combined, alloc).filter(({ values }) =>
    identifiers.has(values.administrationidentifier ?? values.assessmentidentifier));
}

/** The sourcedId each pair shares. */
export const CASE_PAIR_IDS = {
  assessments: assessmentId(FX_ASSESSMENT, 'FX-Case'),
  assessmentofferings: offeringId(FX_ASSESSMENT, 'FX-Math', LEA, 'Retest')
};

/** Rows each view gains from the fixture. */
export const EXPECTED_COUNTS = {
  assessments: 8,
  assessmentofferings: 5,
  assessmentenrollments: 5,
  assessmentauthorgs: 16 // 3 defining, 5 assigning, 4 participating, 4 registration schools
};

/**
 * Expected values by view: { view, key, values } where key is the text the sourcedId hashes,
 * or { view, key, absent: true }. Columns in `unordered` hold arrays whose order the SQL leaves open.
 */
export const EXPECTATIONS = [
  {
    view: 'assessments', id: MATH,
    values: {
      title: 'Fixture Mathematics', identifier: 'FX-Math', version: '2', category: 'State assessment',
      subjects: ['Mathematics', 'Reading'], grades: ['Ninth grade', 'Tenth grade'], org: null, course: null, schoolYear: null,
      definingEducationOrganizationId: null, dateLastModified: at(LAST_MODIFIED),
      metadata: {
        edfi: {
          resource: 'assessments', naturalKey: { namespace: FX_ASSESSMENT, assessmentIdentifier: 'FX-Math' },
          assessmentFamily: 'Fixture Family', assessmentForm: 'Form A', revisionDate: '2025-07-01', adaptiveAssessment: true
        }
      }
    }
  },
  {
    view: 'assessments', id: SCIENCE,
    values: {
      org: null, subjects: [], grades: [], category: null, version: null, definingEducationOrganizationId: String(SERVICE_CENTER),
      metadata: { edfi: { resource: 'assessments', naturalKey: { namespace: FX_ASSESSMENT, assessmentIdentifier: 'FX-Science' }, educationOrganizationId: SERVICE_CENTER } }
    }
  },
  { view: 'assessments', id: WRITING, values: { org: rosterOrgRef(LEA_B), subjects: ['Writing'], definingEducationOrganizationId: String(LEA_B) } },
  { view: 'assessments', id: COLLISION_A, values: { title: 'Collision A', identifier: 'TEST-PART1' } },
  { view: 'assessments', id: COLLISION_B, values: { title: 'Collision B', identifier: 'PART1' } },
  { view: 'assessments', id: ESCAPES, values: { title: '[Pilot]', identifier: 'Esc\\Back|Pipe-Ñu' } },
  // code point order: upper case, then the hyphenated code, then lower case
  { view: 'assessments', id: ORDER, values: { subjects: ['Ac', 'Re-test', 'ab'] } },
  { view: 'assessments', id: VENDOR, values: { org: null, definingEducationOrganizationId: String(SERVICE_CENTER) } },
  {
    view: 'assessmentofferings', id: O1,
    values: {
      title: 'Spring Window|A', assessment: assessmentRef(MATH), org: rosterOrgRef(SEA), assessmentSourcedId: MATH,
      // three windows, the last open-ended: the earliest start, and no end
      startDate: '2026-03-01', endDate: null, class: null, terms: [],
      // the later participation change
      dateLastModified: at('2026-02-06T10:00:00Z'),
      metadata: {
        edfi: {
          resource: 'assessmentAdministrations',
          naturalKey: { namespace: FX_ASSESSMENT, assessmentIdentifier: 'FX-Math', assigningEducationOrganizationId: SEA, administrationIdentifier: 'Spring Window|A' },
          participatingEducationOrganizations: [
            { educationOrganizationId: LEA, org: rosterOrgRef(LEA) },
            { educationOrganizationId: LEA_B, org: rosterOrgRef(LEA_B) }
          ],
          // by start date; the open-ended one has no end date
          testingPeriods: [
            { beginDate: '2026-03-01', endDate: '2026-03-05' },
            { beginDate: '2026-04-01', endDate: '2026-04-02' },
            { beginDate: '2026-05-01' }
          ]
        }
      }
    }
  },
  { view: 'assessmentofferings', id: O2, values: { org: rosterOrgRef(LEA), startDate: null, endDate: null, terms: [], dateLastModified: at(LAST_MODIFIED) } },
  { view: 'assessmentofferings', id: O5, values: { org: null, assessment: assessmentRef(VENDOR), startDate: null, endDate: null } },
  {
    view: 'assessmentofferings', id: O3,
    values: {
      org: null, assessment: assessmentRef(SCIENCE), startDate: '2026-02-10', endDate: '2026-02-10',
      metadata: {
        edfi: {
          resource: 'assessmentAdministrations',
          naturalKey: { namespace: FX_ASSESSMENT, assessmentIdentifier: 'FX-Science', assigningEducationOrganizationId: SERVICE_CENTER, administrationIdentifier: 'Vendor Sitting' },
          testingPeriods: [{ beginDate: '2026-02-10', endDate: '2026-02-10' }]
        }
      }
    }
  },
  // two closed windows: the first start and the last end
  { view: 'assessmentofferings', id: O4, values: { org: rosterOrgRef(LEA_B), assessmentSourcedId: MATH, startDate: '2026-03-15', endDate: '2026-04-12' } },
  {
    view: 'assessmentenrollments', id: R1,
    values: {
      user: rosterUserRef(`STU-FX-STU-1-${HIGH}`), school: rosterOrgRef(HIGH), assessmentOffering: offeringRef(O1), class: null, role: 'student',
      registrationStatus: 'registered', beginDate: null, endDate: null, educationOrganizationId: String(HIGH), assessmentOfferingSourcedId: O1,
      dateLastModified: at('2026-02-07T09:00:00Z'),
      metadata: {
        edfi: {
          resource: 'studentAssessmentRegistrations',
          naturalKey: {
            namespace: FX_ASSESSMENT, assessmentIdentifier: 'FX-Math', assigningEducationOrganizationId: SEA,
            administrationIdentifier: 'Spring Window|A', educationOrganizationId: LEA, studentUniqueId: 'FX-STU-1'
          },
          assessmentGradeLevel: 'Tenth grade', platformType: 'Computer-based'
        }
      }
    }
  },
  { view: 'assessmentenrollments', id: R2, values: { user: rosterUserRef(`STU-FX-STU-6-${SCHOOL_B1}`), school: rosterOrgRef(SCHOOL_B1), educationOrganizationId: String(SCHOOL_B1) } },
  { view: 'assessmentenrollments', id: R3, values: { assessmentOffering: offeringRef(O2), assessmentOfferingSourcedId: O2, registrationStatus: 'registered' } },
  {
    view: 'assessmentenrollments', id: R4,
    values: {
      assessmentOffering: offeringRef(O3),
      metadata: {
        edfi: {
          resource: 'studentAssessmentRegistrations',
          naturalKey: {
            namespace: FX_ASSESSMENT, assessmentIdentifier: 'FX-Science', assigningEducationOrganizationId: SERVICE_CENTER,
            administrationIdentifier: 'Vendor Sitting', educationOrganizationId: LEA_B, studentUniqueId: 'FX-STU-6'
          },
          testingEducationOrganization: { educationOrganizationId: LEA, org: rosterOrgRef(LEA) },
          reportingEducationOrganization: { educationOrganizationId: SERVICE_CENTER }
        }
      }
    }
  },
  { view: 'assessmentenrollments', id: R5, values: { user: rosterUserRef(`STU-FX-STU-7-${HIGH}`), school: rosterOrgRef(HIGH) } },
  {
    view: 'assessmentauthorgs', id: authOrgId(SCIENCE, null, SERVICE_CENTER, 'defining'),
    values: { assessmentSourcedId: SCIENCE, assessmentOfferingSourcedId: null, educationOrganizationId: String(SERVICE_CENTER), orgRole: 'defining' }
  },
  { view: 'assessmentauthorgs', id: authOrgId(MATH, O1, SEA, 'assigning'), values: { assessmentOfferingSourcedId: O1, orgRole: 'assigning' } },
  { view: 'assessmentauthorgs', id: authOrgId(VENDOR, O5, SERVICE_CENTER, 'assigning'), values: { assessmentSourcedId: VENDOR, orgRole: 'assigning' } },
  { view: 'assessmentauthorgs', id: authOrgId(MATH, O4, LEA, 'participating'), values: { educationOrganizationId: String(LEA) } },
  // one row per registration school, however many students
  { view: 'assessmentauthorgs', id: authOrgId(MATH, O1, HIGH, 'registration'), values: { orgRole: 'registration' } },
  { view: 'assessmentauthorgs', id: authOrgId(SCIENCE, O3, SCHOOL_B1, 'registration'), values: { assessmentSourcedId: SCIENCE } },
  // testing and reporting organizations are not authorization organizations
  { view: 'assessmentauthorgs', id: authOrgId(SCIENCE, O3, LEA, 'registration'), absent: true }
];

/**
 * What each caller sees of the fixture's assessment rostering rows: the authorization
 * filters run against the fixture with toOdsHierarchyRows loaded. Assessments without a defining
 * organization are visible to everyone; testing organizations never widen access.
 */
export const ASSESSMENT_VISIBILITY = {
  [SEA]: {
    assessments: [MATH, SCIENCE, WRITING, COLLISION_A, COLLISION_B, ESCAPES, ORDER],
    assessmentofferings: [O1, O2, O3, O4],
    assessmentenrollments: [R1, R2, R3, R4, R5]
  },
  [LEA]: {
    assessments: [MATH, COLLISION_A, COLLISION_B, ESCAPES, ORDER],
    assessmentofferings: [O1, O2, O4],
    assessmentenrollments: [R1, R3, R5]
  },
  [LEA_B]: {
    assessments: [MATH, SCIENCE, WRITING, COLLISION_A, COLLISION_B, ESCAPES, ORDER],
    assessmentofferings: [O1, O3, O4],
    assessmentenrollments: [R2, R4]
  },
  [HIGH]: {
    assessments: [MATH, COLLISION_A, COLLISION_B, ESCAPES, ORDER],
    assessmentofferings: [O1, O2, O4],
    assessmentenrollments: [R1, R3, R5]
  },
  [MIDDLE]: {
    assessments: [MATH, COLLISION_A, COLLISION_B, ESCAPES, ORDER],
    assessmentofferings: [O1, O4],
    assessmentenrollments: []
  },
  [SCHOOL_B1]: {
    assessments: [MATH, SCIENCE, WRITING, COLLISION_A, COLLISION_B, ESCAPES, ORDER],
    assessmentofferings: [O1, O3],
    assessmentenrollments: [R2, R4]
  }
};

// Every fixture row of the assessment views, including the ones no caller in ASSESSMENT_VISIBILITY sees
export const ASSESSMENT_FIXTURE_IDS = {
  assessments: [MATH, SCIENCE, WRITING, COLLISION_A, COLLISION_B, ESCAPES, ORDER, VENDOR],
  assessmentofferings: [O1, O2, O3, O4, O5],
  assessmentenrollments: [R1, R2, R3, R4, R5]
};

// Callers that claim two organizations see what each sees alone: none of these pairs has a
// registration at one organization's school for a student only the other is related to
export const ASSESSMENT_CLAIM_PAIRS = [[HIGH, LEA_B], [MIDDLE, SCHOOL_B1]];

// A caller who reaches every published organization skips the enrollment filter, but assessments and
// offerings stay filtered: the service center's own assessment and sitting stay hidden
export const ASSESSMENT_FULL_ACCESS_VISIBILITY = {
  assessments: [MATH, SCIENCE, WRITING, COLLISION_A, COLLISION_B, ESCAPES, ORDER],
  assessmentofferings: [O1, O2, O3, O4],
  assessmentenrollments: [R1, R2, R3, R4, R5]
};

