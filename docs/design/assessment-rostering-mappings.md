# Assessment registration: how the Ed-Fi data maps

A draft of a OneRoster assessment registration service over Ed-Fi assessment registration data
(Data Standard 5.2 and later). The 1EdTech specification for the service is itself a draft, so the
base path, the scopes and the resource shapes are provisional. This page is what an engineer needs
to work on the code. The code and the flag still say "assessment rostering", the service's working
name when the first draft was built.

## Switching it on

- `ASSESSMENT_ROSTERING_ENABLED=true` mounts the routes, adds the service to `/swagger.json`
  (`config/swagger-assessment-rostering.yml`) and to discovery (`urls.assessmentRegistrationApi`),
  and adds the views to the PostgreSQL refresh jobs. Off by default; off, the service is unchanged,
  and startup removes any refresh schedules for the views that an earlier run left in pg-boss.
  Instances that share a pg-boss database share its schedules, so give them all the same value.
- Base path: `/ims/oneroster/assessment-registration/v1p0/`, one constant in
  `src/config/assessment-rostering.js`.
- Scopes: a token needs one of the scopes in `ASSESSMENT_ACCEPTED_SCOPES`, in the same file. For now
  those are `roster.readonly` and `roster-core.readonly`. The service is to have scopes of its own,
  which aren't named yet. When they are, change that list, `securitySchemes` in `config/swagger.yml`
  and the `security` entries in the OpenAPI fragment. Until then, turning the service on lets every
  client with a rostering scope read assessment registrations, including which tests a student is
  registered for.
- A data store without the views (Data Standard 4.0, or not deployed) answers 404 "Assessment
  registration is not available for this data store." on these endpoints only. The database error has to
  name a `oneroster12` assessment view; any other missing object, such as an `auth` table, stays a 500.

## Resources

| OneRoster | Ed-Fi | Endpoints |
| --- | --- | --- |
| `assessments` | Assessment | `/assessments`, `/assessments/{id}`, `/assessments/{id}/assessmentOfferings` |
| `assessmentOfferings` | AssessmentAdministration (one offering per administration, offered by the assigning organization) | `/assessmentOfferings`, `/assessmentOfferings/{id}`, `/assessmentOfferings/{id}/assessmentEnrollments` |
| `assessmentEnrollments` | StudentAssessmentRegistration (students only) | `/assessmentEnrollments`, `/assessmentEnrollments/{id}` |

A sub-collection answers 404 when its parent doesn't exist or isn't visible to the caller.

## How this differs from the draft model

The field names follow the draft model for the service: `startDate`, `endDate` and `terms` on an
offering, `schoolYear` on an assessment, `registrationStatus` and `class` on an enrollment. The
draft model's names are still under review, so these may be renamed. Each one is in the views, the
resource configs in `oneRosterController.js` and the OpenAPI fragment. Two things don't follow the
draft model yet:

- **One offering per administration.** The draft model puts an offering at one school. Ed-Fi records
  an administration for an assigning organization and has no per-school record of it, so this
  service publishes one offering per administration, and its organization is in `org`, not
  `school`. An offering per school would be derived from the registrations; it changes offering ids
  and the authorization rules, and isn't built.
- **Scopes.** The rostering scopes are accepted until the service's own are named (above).

Enrollments are served from this service's own endpoint, not from the rostering enrollments
endpoint, where every record has a class.

## Source tables

| Purpose | Table (PostgreSQL lower case; SQL Server PascalCase) |
| --- | --- |
| Assessment | `edfi.assessment` |
| Subjects | `edfi.assessmentacademicsubject` |
| Grades | `edfi.assessmentassessedgradelevel` |
| Administration | `edfi.assessmentadministration` |
| Testing periods | `edfi.assessmentadministrationperiod` |
| Participating orgs | `edfi.assessmentadministrationparticipation` |
| Registration | `edfi.studentassessmentregistration` |
| Descriptors | `edfi.descriptor` |
| Published orgs | `edfi.school`, `localeducationagency`, `stateeducationagency` |

Data Standard 6.1: the assessment has a single `academicSubjectDescriptor` (subjects is an array
of one), the registration references a StudentDemographic instead of a
StudentEducationOrganizationAssociation (same key columns), and assessment identifiers are up to
120 characters.

## Views

Each data store gets three views plus a helper, in every artifact set that has assessment data
(`standard/<ds>/artifacts/{pgsql,mssql}/core/assessment*.sql`):

| View | Hidden columns (not selectable or filterable) |
| --- | --- |
| `oneroster12.assessments` | `definingEducationOrganizationId`, `authorizationKey` |
| `oneroster12.assessmentofferings` | `assessmentSourcedId` (sub-collection), `authorizationKey` |
| `oneroster12.assessmentenrollments` | `educationOrganizationId` (the registration's school), `participantUSI`, `assessmentOfferingSourcedId` (sub-collection) |
| `oneroster12.assessmentauthorgs` | the helper: one row per (assessment, offering, organization, role), role `defining`, `assigning`, `participating` or `registration`; `sourcedId` is only a row key, and `assessmentKey` and `assessmentOfferingKey` hold the `authorizationKey` of the assessment and the offering |

Rules every artifact set follows:
- No view reads another, so the drop-and-recreate deploy and the refresh order don't matter.
- `subjects` and `grades` are always arrays, `[]` when empty, with each code value once (two
  namespaces can use the same one), in a fixed order (code value by code
  point, `COLLATE "C"` / `Latin1_General_100_BIN2`, so locale and engine don't change it).
- An offering has one testing window. `startDate` is the earliest begin date of the administration's
  periods and `endDate` the latest end date. `endDate` is null when any period is open-ended, and
  both are null when there are no periods. A single range covers the gaps between periods, so each
  period is also listed in `metadata.edfi.testingPeriods` as `{beginDate, endDate}`, by begin date
  and then end date (open-ended last); an open-ended period has no `endDate` there, and the key is
  left out when there are no periods. Both dates can be filtered on. The offering config marks them
  as open-ended (`openEndedDateFields`), a setting the query service doesn't read yet. Once it does,
  `endDate>=` and `startDate<=` also match an offering without that date, so an open-ended window,
  or an offering with no periods, isn't filtered out of a date range. Until then a comparison never
  matches a missing date.
- `terms` on an offering is always `[]`: Ed-Fi has no link from an administration to a session.
- An org reference (`assessment.org`, `assessmentOffering.org`, the participating, testing and
  reporting orgs in metadata) is a GUIDRef only when the organization is a school, district or state,
  the ones the orgs endpoint publishes. Otherwise the reference is left out and the Ed-Fi id stays in
  metadata.
- `metadata.edfi` holds `resource`, the Ed-Fi `naturalKey`, and the Ed-Fi values with no OneRoster
  field (null values left out).
- `dateLastModified` of an offering is the later of the administration and its participation rows;
  a change to its periods restamps the administration. Removing a participation row changes who sees
  the offering without moving this date forward (it can move back), so a client polling on
  `dateLastModified` misses it.
- A student with education organization associations at both district and school can be registered
  through each. Ed-Fi stores two registrations, so two enrollments are published for the same user,
  offering and school; `metadata.edfi.naturalKey.educationOrganizationId` tells them apart.
- `role` is always `student` and `registrationStatus` always `registered`: an Ed-Fi registration has
  no status, and one that exists is registered. A registration deleted in Ed-Fi drops out of the
  collection; nothing is published as withdrawn or `tobedeleted`.
- Ed-Fi registrations have no dates, so `beginDate` and `endDate` on an enrollment are absent.
  `class` on offerings and enrollments, and `course` and `schoolYear` on assessments, are absent:
  Ed-Fi has no source. (Ed-Fi links sections to an assessment, not to an administration.)
- An `href` is relative to the service's base path, as on the rostering endpoints: append it to the
  base path to get the record's URL. Inside the service that gives `/assessments/<id>` and
  `/assessmentOfferings/<id>`. A user or an org is served by the rostering service, two path levels
  up and across, so those links are `/../../rostering/v1p2/users/<id>` and
  `/../../rostering/v1p2/orgs/<id>`: appended to `/ims/oneroster/assessment-registration/v1p0`, they
  resolve to `/ims/oneroster/rostering/v1p2/...`, with or without a tenant or context prefix.
  `sourcedId` and `type` are there for consumers that don't follow links.

## sourcedIds

New resources: `md5` of the natural-key parts joined with `|`, each string part lower-cased and then
escaped (`\` to `\\`, `|` to `\|`), so that no two keys produce the same input. Numbers are written
as they are. Both engines hash the UTF-8 bytes, so a non-ASCII key such as `Ñ` gets the same id on
PostgreSQL and SQL Server (the rostering views on SQL Server hash `VARCHAR`, which differs for
non-ASCII keys). Lower-casing itself isn't the same everywhere: `İ` becomes `i` on the local
PostgreSQL databases and on SQL Server 2022, but `i̇` in JavaScript, so the fixture's reference
`k()` (and possibly a PostgreSQL database on the ICU provider) gives a different id for such a key.
Keys are normally ASCII.

| Resource | Key | Grand Bend example |
| --- | --- | --- |
| assessment | namespace, assessmentIdentifier | `942f89174d3829db3412893c78f6b4e0` |
| assessmentOffering | + assigningEducationOrganizationId, administrationIdentifier | `50f7682c5b6ac5078efa3fb97df56acb` |
| assessmentEnrollment | + educationOrganizationId, studentUniqueId | `9d8dbd5010a90daca58f4e3e3bf31173` |

References to users and orgs keep the existing formulas: `md5('STU-' + studentUniqueId + '-' +
schoolId)` and `md5(educationOrganizationId)`. Lower-casing means two keys that differ only in case
share an id. A database with case-sensitive keys (ODS PostgreSQL) can hold both records, for example
administrations `Retest` and `RETEST` of one assessment. They then share one id, and
`GET /assessmentOfferings/<id>` returns either one to a caller who can see both. A caller who can see
only one gets only that one: the authorization filters match on `authorizationKey`, which keeps case,
not on `sourcedId`. Students whose unique ids differ only in case can likewise share an enrollment id in
one offering. Ed-Fi's SQL Server ODS is
case-insensitive, so it can't hold both, except for a few letters its collation keeps apart and
`LOWER()` doesn't (`İ` and `i`, for example); that table's refresh then fails on its primary key.

## Authorization

Same mechanism as the rostering endpoints (`AuthorizationQueryService`): the caller's ed-org claims,
the Ed-Fi `auth` hierarchy, and the hidden columns. The three endpoints are in `AUTH_ENDPOINTS`, so an
endpoint without a filter fails closed. A caller who reaches every served organization skips filtering
on assessmentEnrollments only. Assessments and offerings carry organizations the orgs endpoint doesn't
serve (a vendor or service center that defines or assigns a test), so for them reaching every served
organization doesn't mean the filter excludes nothing.

For claimed ed-orgs C: Down(C) is C and everything below it; Up(C) everything above it (the courses
rule); Reach(C) = Down(C) ∪ Up(C).

| Resource | Visible when |
| --- | --- |
| assessmentEnrollments | The registration's school is in Down(C) and the student is related to C. Testing and reporting organizations never widen access. |
| assessmentOfferings | Any of its organizations (assigning, participating, registration schools) is in Down(C), or a participating organization is in Up(C). The assigning organization counts in Up(C) only when no organization is listed as taking part. |
| assessments | No defining organization (Ed-Fi authorizes assessment metadata by namespace, not ed-org), or its defining organization is in Reach(C), or one of its offerings is visible. |

So a school sees the sitting its district assigned, and every enrollment a caller sees points at an
offering, user and school it can also read.

Org references are looser, because a resource is visible through any one of its organizations:
- An org above the caller, as for `courses.org`.
- A sibling. An offering's `org` is its assigning organization, which can sit in another district:
  fixture O4, assigned by district B with district A participating, gives district A an `/orgs/<id>`
  that answers 404. The same holds for `assessment.org` when the assessment is visible only through
  an offering, and for the participating-organization references in metadata.

Going up, the assigning organization counts only when nobody is listed as taking part. A pilot an SEA
assigns with only district B participating stays out of district A's schools, and a district's retest
for one school stays out of its other schools (fixture: MIDDLE doesn't see O2, B1 doesn't see O4). A
school still sees every sitting its students are registered for, through the registration rows. An
offering with no participation rows, such as a state test window, stays visible to every school below
the assigning organization.

## Refresh

- PostgreSQL: materialized views; the pg-boss jobs refresh them when the flag is on and skip a
  database without them. As for the rostering views, the refresh isn't concurrent (the `sourcedId`
  indexes aren't unique), so readers wait until it ends. With 3 million synthetic registrations on a
  laptop, `assessmentenrollments` took minutes to rebuild, and longer than the deploy's default
  120-second limit; raise `PG_STATEMENT_TIMEOUT` for an ODS of that size.
  The scheduled refresh runs under the service's own `DB_REQUEST_TIMEOUT` (30 seconds by default), so
  a view that takes longer to rebuild is cancelled: the endpoint keeps serving the last data and the
  only sign is an error in the log. Raising the setting lets the refresh finish, but it applies to
  every query the service makes, and readers then wait for the whole rebuild.
- SQL Server: tables filled by `oneroster12.sp_refresh_<view>`, run by `sp_refresh_all` (the Agent
  job) after the rostering tables; it skips an assessment table whose procedure isn't deployed, and
  one that fails is logged without stopping the run (the status is then `Partial Success`), and the
  procedure raises an error once the rest is done, so the Agent job reports a failure and retries.
  `deploy-mssql.js` refreshes them after a deploy, and deploys the assessment files only on SQL
  Server 2019 or later (they use a UTF-8 collation to hash). Each refresh truncates and reloads the
  table in one transaction, as the rostering refreshes do, so readers wait until it ends.
  Registrations can far outnumber roster rows: allow for that when scheduling the job on a large
  ODS.
- Data Standard 5.0 and 5.1 deploy the 5.2.0 artifacts but have no Assessment Registration tables (the
  domain is new in 5.2). Every deployer (`setup-oneroster-data.psm1`, `deploy-pgsql.js`,
  `deploy-postgres.sh`, `deploy-mssql.js`) checks for `edfi.AssessmentAdministration` and leaves the
  `assessment*` files out without it; the rule is in `standard/assessment-artifacts.js`.

## Tests

- Unit: `tests/unit-tests/assessment-*.test.js`, `swagger-document*.test.js`.
- Authorization matrix: `tests/assessment-auth-matrix.js` loads the synthetic data in
  `tests/assessment-fixture.js` (a second district, a service center outside `orgs`) in a
  transaction it rolls back, checks the rows the views produce against `EXPECTATIONS`, and runs the
  query service per caller against `ASSESSMENT_VISIBILITY`. It includes callers claiming two
  organizations and one claiming every published organization, who must still not see the service
  center's own assessment and sitting, and it checks that every enrollment's offering and every
  offering's assessment is visible to the same caller. `--engine mssql` runs it on SQL Server. How
  to run it: [tests/README.md](../../tests/README.md).
- Bruno: `tests/bruno/tests-assessment` with `environments/assessment-ods.bru` (needs a client for
  school 255901001).
- `tests/href-integrity.js` checks the assessment links (user, offering, assessment, school, org) at
  the database level: the target exists, and the link resolves to the target's endpoint from the
  assessment base path.
- Not covered: an automated run of `deploy-mssql.js`.

## End-user docs to update (Ed-Fi docs repo, not edited here)

Under `docs/reference/3-oneroster/` in `Ed-Fi-Alliance-OSS/ed-fi-alliance-oss.github.io` (moved there
from `11-oneroster` in May 2026):

- `configuration/environment-variables.md`: `ASSESSMENT_ROSTERING_ENABLED`.
- `configuration/oauth-and-jwt.md`: the assessment endpoints take `roster.readonly` or
  `roster-core.readonly` for now, and will get scopes of their own.
- `data-model/endpoint-source-mapping.md`: the three resources and their Ed-Fi sources.
- `data-model/organization-mapping.md`: org references left out for organizations the orgs endpoint
  doesn't publish, with the Ed-Fi id in metadata.
- `conformance.md`: the service is provisional and not part of OneRoster 1.2 conformance.
- `getting-started/deploy-postgres.md`, `deploy-mssql.md`: the new artifacts deploy with the rest
  on Data Standard 5.2 and 6.1; Data Standard 4.0 has none.

## Out of scope in this draft

Teacher and proctor enrollments (no core Ed-Fi source), battery parts, accommodations and
customizations, an assessment's own period (`edfi.assessmentperiod`) and identification codes, the
participating organization's point of contact, class, term and school year links, write operations,
CSV files, and deleted-record reporting. Each is a later addition that doesn't change any published
id. An offering per school (above) would change offering ids.
