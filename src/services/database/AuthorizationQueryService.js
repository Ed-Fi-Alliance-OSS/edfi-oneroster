// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { getLogger } from '../../utils/logger.js';
import { ASSESSMENT_ENDPOINTS, ASSESSMENT_AUTH_ORGS_VIEW } from '../../config/assessment-rostering.js';

/**
 * Authorization Query Service
 * Handles education organization-based filtering using Ed-Fi auth views
 */

const logger = getLogger('AuthorizationQueryService');

const AUTH_TABLES = {
  orgToOrg: 'educationorganizationidtoeducationorganizationid',
  orgToStudent: 'educationorganizationidtostudentusi',
  orgToStaff: 'educationorganizationidtostaffusi',
  orgToContact: 'educationorganizationidtocontactusi',
  orgToParent: 'educationorganizationidtoparentusi'
};

const AUTH_COLUMNS = {
  sourceOrgId: 'sourceeducationorganizationid',
  targetOrgId: 'targeteducationorganizationid',
  studentUsi: 'studentusi',
  staffUsi: 'staffusi',
  contactUsi: 'contactusi',
  parentUsi: 'parentusi'
};

// Endpoints with a purpose-built authorization filter
const AUTH_ENDPOINTS = {
  orgs: 'orgs',
  users: 'users',
  classes: 'classes',
  courses: 'courses',
  enrollments: 'enrollments',
  demographics: 'demographics',
  academicSessions: 'academicsessions',
  ...ASSESSMENT_ENDPOINTS
};

// Membership set for the full-access short circuit, so an unrecognised endpoint can never
// take the unfiltered path. Derived from the map above so the two cannot drift apart.
const AUTH_ENDPOINT_NAMES = new Set(Object.values(AUTH_ENDPOINTS));

// Always filtered: their filter reads organizations the served orgs don't include (the
// assessmentauthorgs helper keeps a vendor or service center that defines or assigns an
// assessment), so reaching every served organization doesn't mean the filter excludes nothing.
const ALWAYS_FILTERED = new Set([AUTH_ENDPOINTS.assessments, AUTH_ENDPOINTS.assessmentOfferings]);

// The organizations this API serves. Every educationOrganizationId carried by a OneRoster
// resource is one of these, so it is the set the relationship filter can discriminate on.
const ORGS_TABLE = 'orgs';
const ORGS_ORG_ID_COLUMN = 'educationOrganizationId';

class AuthorizationQueryService {
  constructor(knexInstance, schema = 'oneroster12', authSchema = 'auth') {
    this.knex = knexInstance;
    this.schema = schema;
    this.authSchema = authSchema;
    this.parentAuthMapping = null;
  }

  /**
   * Determine whether the caller reaches every education organization in the ODS.
   *
   * When they do, the relationship filter excludes nothing, so evaluating it per row is
   * pure overhead: the auth mappings are correlated subqueries the optimizer cannot estimate
   * through, which forces a nested loop over the whole table.
   *
   * Any error, or an inability to determine coverage, leaves normal filtering in place.
   *
   * @param {Array<string|number>} educationOrganizationIds - Source education organization IDs
   * @returns {Promise<boolean>} True when the caller's reach covers the whole hierarchy
   */
  async hasFullEducationOrganizationAccess(educationOrganizationIds) {
    // No claims means no access, and an empty list would make the coverage query invalid
    if (!educationOrganizationIds || educationOrganizationIds.length === 0) {
      return false;
    }

    const coverage = await this.getOrgCoverage(educationOrganizationIds);

    if (coverage === null) {
      return false;
    }

    // An ODS with no organizations at all must not be read as universal access
    return coverage.servedOrgs > 0 && coverage.unreachableOrgs === 0;
  }

  /**
   * Count the organizations this API serves, and how many of those the caller cannot reach.
   *
   * Measured against the served organizations rather than the auth mapping, so an incomplete
   * mapping cannot read as full coverage and grant unfiltered access.
   *
   * Counted rather than tested for existence. An existence test gives the optimizer a row
   * goal of one, which it satisfies by seeking the auth mapping once per organization;
   * counting lets it read the caller's range of the mapping once and hash join against it,
   * which measures around two orders of magnitude cheaper on a state sized hierarchy.
   *
   * Both figures come from one statement so they describe the same snapshot.
   *
   * @param {Array<string|number>} educationOrganizationIds - Source education organization IDs
   * @returns {Promise<Object|null>} { servedOrgs, unreachableOrgs }, or null if undetermined
   */
  async getOrgCoverage(educationOrganizationIds) {
    // Schema and table names are internal constants and the caller's IDs are bound. The
    // column is bound as an identifier because PostgreSQL defines it as quoted camel case.
    const idPlaceholders = educationOrganizationIds.map(() => '?').join(', ');

    const sql = `select
        (select count(*) from ${this.schema}.${ORGS_TABLE}) as servedorgs,
        (select count(*)
           from ${this.schema}.${ORGS_TABLE} served
          where not exists (
                select 1
                  from ${this.authSchema}.${AUTH_TABLES.orgToOrg} auth_map
                 where auth_map.${AUTH_COLUMNS.sourceOrgId} in (${idPlaceholders})
                   and auth_map.${AUTH_COLUMNS.targetOrgId} = served.??
              )) as unreachableorgs`;

    try {
      const result = await this.knex.raw(sql, [...educationOrganizationIds, ORGS_ORG_ID_COLUMN]);

      // PostgreSQL returns { rows }, MSSQL returns the array directly
      const rows = result?.rows || result;

      if (!Array.isArray(rows) || rows.length === 0) {
        return null;
      }

      // PostgreSQL returns counts as strings, MSSQL as numbers
      const servedOrgs = Number(rows[0]?.servedorgs);
      const unreachableOrgs = Number(rows[0]?.unreachableorgs);

      if (!Number.isFinite(servedOrgs) || !Number.isFinite(unreachableOrgs)) {
        return null;
      }

      return { servedOrgs, unreachableOrgs };
    } catch (error) {
      logger.warn(
        `Unable to determine education organization coverage: ${error.message}`
      );
      return null;
    }
  }

  async resolveParentAuthMapping() {
    const defaultMapping = {
      tableName: AUTH_TABLES.orgToContact,
      usiColumn: AUTH_COLUMNS.contactUsi
    };

    if (this.parentAuthMapping) {
      return this.parentAuthMapping;
    }

    if (!this.knex?.schema || typeof this.knex.schema.withSchema !== 'function') {
      this.parentAuthMapping = defaultMapping;
      return this.parentAuthMapping;
    }

    const candidates = [
      defaultMapping,
      { tableName: AUTH_TABLES.orgToParent, usiColumn: AUTH_COLUMNS.parentUsi }
    ];

    for (const candidate of candidates) {
      try {
        const exists = await this.knex.schema.withSchema(this.authSchema).hasTable(candidate.tableName);
        if (exists) {
          this.parentAuthMapping = candidate;
          return this.parentAuthMapping;
        }
      } catch (error) {
        logger.warn(
          `Unable to check auth view ${candidate.tableName}: ${error.message}`
        );
      }
    }

    this.parentAuthMapping = defaultMapping;

    return this.parentAuthMapping;
  }

  /**
  * Build a subquery for accessible education organization IDs
  * @param {Array<string>} educationOrganizationIds - Source education organization IDs
  * @returns {Object|null} Knex subquery selecting accessible org IDs, or null if input is empty
   */
  buildAccessibleOrgIdsQuery(educationOrganizationIds) {
    if (!educationOrganizationIds || educationOrganizationIds.length === 0) {
      return null;
    }

    return this.knex
      .withSchema(this.authSchema)
      .select(AUTH_COLUMNS.targetOrgId)
      .from(AUTH_TABLES.orgToOrg)
      .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);
  }

  /**
   * Build a subquery for the education organizations above the caller's: the sources of
   * hierarchy rows whose target is a claimed ed-org (the RelationshipsWithEdOrgsOnlyInverted
   * direction). The hierarchy table holds self rows, so the claimed ed-orgs are included.
   * @param {Array<string>} educationOrganizationIds - Claimed education organization IDs
   * @returns {Object} Knex subquery selecting ancestor org IDs
   */
  buildAncestorOrgIdsQuery(educationOrganizationIds) {
    return this.knex
      .withSchema(this.authSchema)
      .select(AUTH_COLUMNS.sourceOrgId)
      .from(AUTH_TABLES.orgToOrg)
      .whereIn(AUTH_COLUMNS.targetOrgId, educationOrganizationIds);
  }

  /**
   * Build authorization filter for organizations
   * Returns SQL WHERE clause to filter orgs table
   */
  async buildOrgAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);

    if (!accessibleOrgIds) {
      return null;
    }

    return { field: 'educationOrganizationId', values: accessibleOrgIds };
  }

  /**
   * Build authorization filter for users (students/teachers)
   * Returns SQL WHERE clause to filter users table
   */
  async buildUserAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);
    const parentAuthMapping = await this.resolveParentAuthMapping();

    if (!accessibleOrgIds) {
      return null;
    }

    const studentAuthQuery = () =>
      this.knex
        .withSchema(this.authSchema)
        .select(AUTH_COLUMNS.studentUsi)
        .from(AUTH_TABLES.orgToStudent)
        .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);

    const staffAuthQuery = () =>
      this.knex
        .withSchema(this.authSchema)
        .select(AUTH_COLUMNS.staffUsi)
        .from(AUTH_TABLES.orgToStaff)
        .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);

    const contactAuthQuery = () =>
      this.knex
        .withSchema(this.authSchema)
        .select(parentAuthMapping.usiColumn)
        .from(parentAuthMapping.tableName)
        .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);


    return {
      apply: query =>
        query.whereIn('users.educationOrganizationId', accessibleOrgIds)
        .where(builder => {
            builder.orWhere(studentFilter => {
              studentFilter
                .where('users.role', 'student')
                .whereIn('users.participantUSI', studentAuthQuery());
            });

            builder.orWhere(parentFilter => {
              parentFilter
                .where('users.role', 'parent')
                .whereIn('users.participantUSI', contactAuthQuery());
            });

            builder.orWhere(staffFilter => {
              staffFilter
                .whereNotIn('users.role', ['student', 'parent'])
                .whereIn('users.participantUSI', staffAuthQuery());
            });
        })
    };
  }

  /**
   * Build authorization filter for classes
   * Returns SQL WHERE clause to filter classes table
   */
  async buildClassAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);

    if (!accessibleOrgIds) {
      return null;
    }

    return { field: 'educationOrganizationId', values: accessibleOrgIds };
  }

  /**
   * Build authorization filter for courses
   * Returns SQL WHERE clause to filter courses table
   */
  async buildCourseAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);

    if (!accessibleOrgIds) {
      return null;
    }

    /**
    * Uses the RelationshipsWithEdOrgsOnlyInverted authorization strategy to enable
    * reference data access up the education organization hierarchy. The parent
    * EducationOrganizationId is derived from the authorized EducationOrganizationId,
    * allowing schools to read district-level course records while preventing access
    * to data owned by other schools or districts.
    */
    const courseSourceOrgQuery = () => this.buildAncestorOrgIdsQuery(educationOrganizationIds);

    return {
      apply: query =>
        query.where(builder => {
          builder
            .whereIn('courses.educationOrganizationId', accessibleOrgIds)
            .orWhereIn('courses.educationOrganizationId', courseSourceOrgQuery());
        })
    };
  }

  /**
   * Build authorization filter for enrollments
   * Returns SQL WHERE clause to filter enrollments table
   */
  async buildEnrollmentAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);

    if (!accessibleOrgIds) {
      return null;
    }

    const studentAuthQuery = () =>
      this.knex
        .withSchema(this.authSchema)
        .select(AUTH_COLUMNS.studentUsi)
        .from(AUTH_TABLES.orgToStudent)
        .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);

    const staffAuthQuery = () =>
      this.knex
        .withSchema(this.authSchema)
        .select(AUTH_COLUMNS.staffUsi)
        .from(AUTH_TABLES.orgToStaff)
        .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);

    return {
      apply: query =>
        query
          .whereIn('enrollments.educationOrganizationId', accessibleOrgIds)
          .where(builder => {
            builder
              .where(studentFilter => {
                studentFilter
                  .where('enrollments.role', 'student')
                  .whereIn('enrollments.participantUSI', studentAuthQuery());
              })
              .orWhere(staffFilter => {
                staffFilter
                  .where('enrollments.role', 'teacher')
                  .whereIn('enrollments.participantUSI', staffAuthQuery());
              });
          })
    };
  }

  /**
   * Build authorization filter for demographics
   * Returns SQL WHERE clause to filter demographics table
   */
  async buildDemographicsAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);

    if (!accessibleOrgIds) {
      return null;
    }

    const studentAuthQuery = () =>
      this.knex
        .withSchema(this.authSchema)
        .select(AUTH_COLUMNS.studentUsi)
        .from(AUTH_TABLES.orgToStudent)
        .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);

     return {
      apply: query =>
        query
          .whereIn('demographics.educationOrganizationId', accessibleOrgIds)
          .where(builder => {
            builder
              .where(studentFilter => {
                studentFilter
                  .whereIn('demographics.studentUSI', studentAuthQuery());
              })
          })
    };
  }

  /**
   * Build authorization filter for academic sessions
   * Returns SQL WHERE clause to filter academicsessions table
   */
  async buildAcademicSessionAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);

    if (!accessibleOrgIds) {
      return null;
    }

    /**
    * Uses the RelationshipsWithEdOrgsOnlyInverted authorization strategy for schoolYear.
    * The parent EducationOrganizationId is derived from the authorized
    * EducationOrganizationId so schools can read district-level school year records
    */
    const schoolYearSourceOrgQuery = () => this.buildAncestorOrgIdsQuery(educationOrganizationIds);

    return {
      apply: query =>
        query.where(builder => {
          builder
            .where(nonSchoolYearFilter => {
              nonSchoolYearFilter
                .where('academicsessions.type', '!=', 'schoolYear')
                .whereIn('academicsessions.educationOrganizationId', accessibleOrgIds);
            })
            .orWhere(schoolYearFilter => {
              schoolYearFilter
                .where('academicsessions.type', 'schoolYear')
                .where(schoolYearOrgBuilder => {
                  schoolYearOrgBuilder
                    .whereIn('academicsessions.educationOrganizationId', schoolYearSourceOrgQuery())
                    .orWhereIn('academicsessions.educationOrganizationId', accessibleOrgIds);
                });
            });
        })
    };
  }

  /**
   * Build authorization filter for assessment enrollments (Ed-Fi StudentAssessmentRegistration)
   *
   * The student branch of the enrollments filter: the registration's school is at or below a
   * claimed ed-org, and the student is related to one. The testing and reporting organizations
   * on a registration never widen access, so a testing vendor's ed-org can't see a district's
   * students. educationOrganizationId is the school of the registration's StudentSchoolAssociation.
   */
  async buildAssessmentEnrollmentAuthorizationFilter(educationOrganizationIds) {
    const accessibleOrgIds = this.buildAccessibleOrgIdsQuery(educationOrganizationIds);

    if (!accessibleOrgIds) {
      return null;
    }

    const studentAuthQuery = () =>
      this.knex
        .withSchema(this.authSchema)
        .select(AUTH_COLUMNS.studentUsi)
        .from(AUTH_TABLES.orgToStudent)
        .whereIn(AUTH_COLUMNS.sourceOrgId, educationOrganizationIds);

    const table = ASSESSMENT_ENDPOINTS.assessmentEnrollments;

    return {
      apply: query =>
        query
          .whereIn(`${table}.educationOrganizationId`, accessibleOrgIds)
          .whereIn(`${table}.participantUSI`, studentAuthQuery())
    };
  }

  /**
   * Build a subquery for the assessments or offerings with an organization in the caller's
   * reach, read from the assessmentauthorgs helper view: an organization at or below a claimed
   * ed-org (Down), or above one (Up). Up doesn't count an offering's assigning organization
   * when the offering has participating organizations: a state-assigned sitting that only
   * district B takes part in stays out of district A's schools.
   * @param {string} keyColumn - assessmentKey or assessmentOfferingKey, matched to the view's authorizationKey.
   *   Not a sourcedId: those ignore case, and PostgreSQL can hold two keys that differ only in case.
   */
  buildAssessmentAuthOrgsQuery(keyColumn, educationOrganizationIds) {
    const helper = () =>
      this.knex
        .withSchema(this.schema)
        .select(`${ASSESSMENT_AUTH_ORGS_VIEW}.${keyColumn}`)
        .from(ASSESSMENT_AUTH_ORGS_VIEW)
        .whereNotNull(`${ASSESSMENT_AUTH_ORGS_VIEW}.${keyColumn}`);
    const orgId = `${ASSESSMENT_AUTH_ORGS_VIEW}.educationOrganizationId`;

    const down = helper().whereIn(orgId, this.buildAccessibleOrgIdsQuery(educationOrganizationIds));
    const up = helper()
      .whereIn(orgId, this.buildAncestorOrgIdsQuery(educationOrganizationIds))
      .where(role => {
        role
          .whereNot(`${ASSESSMENT_AUTH_ORGS_VIEW}.orgRole`, 'assigning')
          .orWhereNotExists(
            this.knex
              .withSchema(this.schema)
              .select(this.knex.raw('1'))
              .from(`${ASSESSMENT_AUTH_ORGS_VIEW} as participant`)
              .where('participant.orgRole', 'participating')
              .whereColumn('participant.assessmentOfferingKey', `${ASSESSMENT_AUTH_ORGS_VIEW}.assessmentOfferingKey`)
          );
      });

    // UNION, not OR: it removes the helper's repeated keys, and both engines plan each side on its own
    return down.union([up]);
  }

  /**
   * Build authorization filter for assessment offerings (Ed-Fi AssessmentAdministration)
   *
   * Visible when any of the offering's organizations is at or below a claimed ed-org (the
   * assigning organization, every participating organization, every school with a registration
   * on it), or a participating organization is above one. Up matters because a district usually
   * takes part and its schools sit the test; the assigning organization counts going up only
   * when nobody is listed as taking part. The registration schools cover an offering assigned by
   * an organization outside the hierarchy, so every visible enrollment's offering is visible too.
   */
  async buildAssessmentOfferingAuthorizationFilter(educationOrganizationIds) {
    if (!this.buildAccessibleOrgIdsQuery(educationOrganizationIds)) {
      return null;
    }

    const table = ASSESSMENT_ENDPOINTS.assessmentOfferings;

    return {
      apply: query =>
        query.whereIn(
          `${table}.authorizationKey`,
          this.buildAssessmentAuthOrgsQuery('assessmentOfferingKey', educationOrganizationIds)
        )
    };
  }

  /**
   * Build authorization filter for assessments (Ed-Fi Assessment)
   *
   * Ed-Fi authorizes assessment metadata by namespace, not by ed-org, so an assessment with no
   * defining organization is visible to every caller. Otherwise it is visible when its defining
   * organization is above or below a claimed ed-org, or an organization of any of its offerings
   * makes that offering visible (buildAssessmentAuthOrgsQuery). definingEducationOrganizationId is
   * the Ed-Fi value, kept even when the org GUIDRef is null because the organization isn't one
   * OneRoster publishes.
   */
  async buildAssessmentAuthorizationFilter(educationOrganizationIds) {
    if (!this.buildAccessibleOrgIdsQuery(educationOrganizationIds)) {
      return null;
    }

    const table = ASSESSMENT_ENDPOINTS.assessments;

    return {
      apply: query =>
        query.whereIn(
          `${table}.authorizationKey`,
          this.buildAssessmentAuthOrgsQuery('assessmentKey', educationOrganizationIds).union([
            this.knex
              .withSchema(this.schema)
              .select('authorizationKey')
              .from(table)
              .whereNull('definingEducationOrganizationId')
          ])
        )
    };
  }

  /**
   * Apply authorization filter to a Knex query
   * @param {Object} query - Knex query builder object
   * @param {Object} authFilter - Authorization filter { field, values } or { apply }
   * @returns {Object} Modified Knex query
   */
  applyAuthorizationFilter(query, authFilter) {
    if (!authFilter) {
      return query;
    }

    if (typeof authFilter.apply === 'function') {
      return authFilter.apply(query);
    }

    if (!authFilter.values) {
      return query;
    }

    if (typeof authFilter.values.toSQL === 'function') {
      return query.whereIn(authFilter.field, authFilter.values);
    }

    // An empty set of accessible education organization IDs means the caller reaches nothing,
    // so the filter must exclude every row. Stated explicitly rather than relying on knex
    // emitting "1 = 0" for an empty whereIn.
    if (authFilter.values.length === 0) {
      return query.whereRaw('1 = 0');
    }

    const stringValues = authFilter.values.map(v => String(v));

    return query.whereIn(authFilter.field, stringValues);
  }

  /**
   * Get authorization filter for any endpoint
   * @param {string} endpoint - Endpoint name (e.g., 'users', 'classes', 'orgs')
   * @param {Array<string>} educationOrganizationIds - Education org IDs to filter by
   * @returns {Object|null} Authorization filter object
   */
  async getAuthorizationFilter(endpoint, educationOrganizationIds) {
    if (!educationOrganizationIds || educationOrganizationIds.length === 0) {
      return null;
    }

    // Restricted to endpoints with a filter of their own, so an unrecognised endpoint falls
    // through to the null return below rather than reaching the pass-through. fullAccess lets
    // callers report that filtering was skipped; apply() keeps the shape uniform for
    // applyAuthorizationFilter.
    if (AUTH_ENDPOINT_NAMES.has(endpoint) && !ALWAYS_FILTERED.has(endpoint) &&
        await this.hasFullEducationOrganizationAccess(educationOrganizationIds)) {
      return { fullAccess: true, apply: query => query };
    }

    switch (endpoint) {
      case AUTH_ENDPOINTS.orgs:
        return await this.buildOrgAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.users:
        return await this.buildUserAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.classes:
        return await this.buildClassAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.courses:
        return await this.buildCourseAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.enrollments:
        return await this.buildEnrollmentAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.demographics:
        return await this.buildDemographicsAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.academicSessions:
        return await this.buildAcademicSessionAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.assessments:
        return await this.buildAssessmentAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.assessmentOfferings:
        return await this.buildAssessmentOfferingAuthorizationFilter(educationOrganizationIds);

      case AUTH_ENDPOINTS.assessmentEnrollments:
        return await this.buildAssessmentEnrollmentAuthorizationFilter(educationOrganizationIds);

      default:
        logger.warn(`No authorization filter defined for endpoint: ${endpoint}`);
        return null;
    }
  }

}

export { AUTH_ENDPOINTS };
export default AuthorizationQueryService;
