# OneRoster View Mappings

## Summary

The Ed-Fi → OneRoster transformation is implemented entirely in SQL artifacts, not in
application code. Artifacts are organized by Ed-Fi Data Standard version and database
engine:

```plaintext
standard/<version>/artifacts/<pgsql|mssql>/core/
  00_setup.sql              -- creates the `oneroster12` schema
  01_descriptors.sql        -- OneRoster descriptor definitions
  02_descriptorMappings.sql -- maps Ed-Fi descriptors -> OneRoster enumerations
  academic_sessions.sql, classes.sql, courses.sql, demographics.sql,
  enrollments.sql, orgs.sql, users.sql  -- one projection per OneRoster resource
```

Key mapping characteristics:

- **Schema:** All projections live in a dedicated `oneroster12` schema in the ODS,
  keeping OneRoster objects separate from the native `edfi` schema.
- **Materialization by engine:** On **PostgreSQL** each OneRoster resource is a
  **materialized view** (with a `sourcedid` index) for read performance; on **SQL
  Server** the equivalent objects are provided with an orchestration layer
  (`master_refresh` + SQL Agent job) to refresh them.
- **Descriptor mapping:** Ed-Fi descriptors are translated to OneRoster enumerated
  values through rows inserted into `edfi.descriptormapping` (for example
  `CalendarEventDescriptor` → instructional-day boolean, `ClassroomPositionDescriptor`
  → teacher-of-record, `TermDescriptor` → OneRoster term type). The application relies
  on these mappings rather than hard-coding value translations.
- **Composition:** Each view joins the underlying Ed-Fi entities required to satisfy
  the OneRoster resource (e.g., `academicsessions` composes `edfi.session`,
  `edfi.school`, and calendar data to derive session start/end dates and type).
- **Refresh:** On PostgreSQL pg-boss can schedule refresh jobs when `PGBOSS_CRON`
  is configured (repository examples commonly use `*/15 * * * *`); on SQL Server
  a SQL Agent job invokes the master refresh script.

> [!TIP]
> The PostgreSQL files are the most readable expression of the logic (one
> `create materialized view` with CTEs per entity). MSSQL implements the _same_
> logic as physical tables populated by stored procedures (see [Engines &
> refresh](#engines--refresh)). When you change a mapping, change both engines
> and keep them in sync.

## Architecture overview

The Ed-Fi ODS is the system of record. This service never queries Ed-Fi tables at request time; instead a separate **`oneroster12`** schema holds one object per OneRoster entity, pre-shaped into the OneRoster 1.2 JSON structure. The API layer (`src/services/database/*QueryService.js`) issues simple `SELECT … WHERE … LIMIT` queries against these objects via knex.

```plaintext
edfi.* (ODS, system of record)
   │  SQL in standard/<version>/artifacts/<engine>/core/*.sql
   ▼
oneroster12.{academicsessions, classes, courses, demographics, enrollments, orgs, users}
   │  knex (filter / page / field-select / authorize)
   ▼
OneRoster 1.2 REST endpoints
```

There are **seven** stored objects. The remaining endpoints in the README are _subsets_ served from these same objects by adding a `WHERE` filter at the API layer (see [Subset endpoints](#subset-endpoints)).

## Cross-cutting conventions

These apply to every view; per-entity sections below only call out deviations.

- **`sourcedId` = `md5(<Ed-Fi natural key>)`.** Every entity's primary identifier is an MD5 hash of its Ed-Fi natural key (e.g. `md5(schoolId)` for a school). This makes IDs deterministic and stable across refreshes, and lets one view reference another (via `href`/`sourcedId`) by recomputing the hash rather than storing foreign keys. **Any change to a `sourcedId` formula must be mirrored everywhere that entity is referenced** — e.g. the class `sourcedId` formula appears in `classes`, `enrollments`, and the `terms` href.
- **Case-folding in keys.** Section-derived keys lowercase the free-text parts (`lower(localcoursecode)`, `lower(sectionidentifier)`, `lower(sessionname)`) so case variants of the same section collapse to one ID. Numeric keys (schoolId, schoolYear) are not folded.
- **`status` is hard-coded `'active'`** and `dateLastModified` comes from the source row's `lastmodifieddate` (sometimes `greatest()` of several joined rows).
- **`metadata.edfi`** carries provenance back to the ODS: the Ed-Fi `resource`, its `naturalKey`, and often `educationOrganizationId`. Consumers use this to trace a OneRoster record to its Ed-Fi origin.
- **References** between entities are emitted as `{ href, sourcedId, type }` JSON objects, where `href` is a relative API path and `sourcedId` is the recomputed MD5 of the target's key.
- **Authorization indexes.** Each object is indexed on `educationOrganizationId` (and `participantUSI` on `enrollments`/`users`, `studentUSI` on `demographics`). `AuthorizationQueryService` filters by these columns to restrict results to the ed-org IDs the caller's token permits.

### Descriptor mapping engine

Ed-Fi uses site-configurable _descriptors_ (e.g. `uri://ed-fi.org/TermDescriptor` value `Fall Semester`) where OneRoster expects fixed enums (e.g. `semester`). The translation is data-driven, not hard-coded in the views:

1. **`01_descriptors.sql`** inserts synthetic descriptors under `uri://1edtech.org/oneroster12/*` namespaces — one per OneRoster enum value (e.g. the `TermDescriptor` values `semester`, `term`, `gradingPeriod`, `schoolYear`).
2. **`02_descriptorMappings.sql`** inserts `edfi.descriptormapping` rows linking each Ed-Fi descriptor value to its OneRoster enum value.
3. Each view joins `edfi.descriptor → edfi.descriptormapping` filtered on `mappednamespace = 'uri://1edtech.org/oneroster12/<Type>'` and reads `mappedvalue`.

Mapped descriptor types: `CalendarEventDescriptor` (instructional-day TRUE/FALSE), `TermDescriptor` (session type), `RaceDescriptor`, `SexDescriptor`, `StaffClassificationDescriptor` (OneRoster role), `ClassroomPositionDescriptor` (primary-teacher TRUE/FALSE), `StudentIdentificationSystemDescriptor` and `StaffIdentificationSystemDescriptor` (TRUE = the code is returned in `userIds`).

**To support site-specific descriptor values, add rows to `02_descriptorMappings.sql`** — no view change needed. Unmapped values produce `NULL`.

**Staff classification defaults (ONEROSTER-118).** `Librarian/Media Specialist` maps to `teacher`: library media specialists are usually certified and many teach library or information-literacy classes, and a mapped classification takes priority over the "teaches a section → `teacher`" fallback, so `aide` would make a teaching librarian an aide while their enrollments say teacher. It also keeps Ed-Fi's split from `Library/Media Support Staff` (→ `aide`) and follows `Instructional Coordinator` → `teacher`. Seven classifications are intentionally left unmapped because they are too broad to map reliably: `All Other Support Staff`, `Support Services Staff`, `Missing`, `LEA Specialist`, `Operational Support`, `Other`, `School Specialist`. They are listed in comments after the `StaffClassificationDescriptor` block of each `02_descriptorMappings.sql`; hosts map them (or local values) to have those staff returned.

## Per-view mappings

### `academicsessions` ← `sessions`, `schools`, `schoolCalendars`

Two row types are `UNION ALL`-ed:

1. **Synthesized school-year rows** (`type='schoolYear'`). OneRoster treats a school year as one global session, but real-world calendars vary by school. The view computes instructional-day windows from `edfi.calendardate` joined to `calendardatecalendarevent`, keeping only days whose `CalendarEventDescriptor` maps to `TRUE`. Because schools within a district disagree on exact start/end, it groups by district (`localEducationAgencyId`) and takes the **modal** (`mode() within group`) first/last instructional day. `sourcedId = md5(localEducationAgencyId-schoolYear)`; `title = "{year-1}-{year}"`.
2. **Ed-Fi session rows** (`type` from `TermDescriptor` mapping → `term`/`semester`/`gradingPeriod`). `sourcedId = md5(schoolId-schoolYear-sessionName)`; `parent` points to the synthesized school-year session.

Nuance: `calendar_windows` uses `grouping sets` to compute both school-level and school+calendar-code windows; `summarize_school_year` keeps only the school-level aggregate (`calendarcode is null`).

### `classes` ← `sections`, `courseOfferings`, `courses`, `schools`

One row per Ed-Fi `section`. `sourcedId = md5(lower(localCourseCode)-schoolId-schoolYear-lower(sectionIdentifier)-lower(sessionName))`. Joins `courseoffering` on the full natural key for the title and course reference, and left-joins `course` on its full key (`courseCode, educationOrganizationId`) for the title fallback; left-joins `sectionclassperiod` aggregated into a `periods` JSON array, grouped/joined on the full Section natural key (`localCourseCode, schoolId, schoolYear, sectionIdentifier, sessionName`) — not `sectionIdentifier` alone, since that value is commonly reused across schools/districts in a shared ODS and would otherwise merge unrelated sections' periods together. `classType` is hard-coded `'scheduled'`; `grades`, `subjects`, `subjectCodes` are `NULL` (not derivable). Emits references to its `course`, `school` (org), and `terms` (academic session).

Nuance: `title` is the trimmed `localCourseTitle`, or `course.courseTitle` when that is blank (`''` only as a safety net). OneRoster specification requires a class title; Ed-Fi model makes the local title optional but requires the course title. `dateLastModified` is `section.lastmodifieddate`; a title change on the course offering or course doesn't bump it.

### `courses` ← `courses`, `courseOfferings`, `schools`, `localEducationAgencies`

One row per Ed-Fi `course`. `sourcedId = md5(educationOrganizationId-courseCode)`. The `course_offerings` CTE collapses offerings to `max(schoolyear)` per `(educationOrganizationId, courseCode)` — the Course natural key, which `courseOffering` carries as its course reference — so a course offered in multiple years still yields a single row. It is grouped and joined on both columns, not `courseCode` alone, since course codes are commonly reused across organizations in a shared ODS and would otherwise let one org's course pick up another org's latest offering year. The `schoolYear` reference is built using `COALESCE(school.localEducationAgencyId, educationOrganizationId)` so the hash matches the `academicsessions` school-year key. However, the reference is only created when the owning education organization resolves to either a School (via the school relationship), or a Local Education Agency (verified through a LEFT JOIN to edfi.localEducationAgency). This restriction exists because `academicsessions` only materializes school-year sessions at LEA level. If a course is owned directly by a State Education Agency or any other non-LEA organization, no matching academic session will exist. In those cases, schoolYear is set to NULL rather than referencing a non-existent session.

### `demographics` ← `students`, `studentSchoolAssociation`, `studentEducationOrganizationAssociation`

One row per `(student, school)`, mirroring the `users` view's school-scoped anchor: `sourcedId = md5('STU-'+studentUniqueId[-schoolId])`, where `schoolId` comes from `studentSchoolAssociation`. This is intentional and is what the OneRoster spec requires — every `demographics` `sourcedId` must match a `user` `sourcedId`, so demographics must use the exact same school-keyed formula, row-for-row, as the student rows in `users`. `student_school` (driven by `studentSchoolAssociation`) is the row driver, so the two views produce the identical set of student `sourcedId`s.

**Race/ethnicity is resolved per-*student*, not per-org.** Race and hispanic/latino data lives in `studentEducationOrganizationAssociation` / `studentEducationOrganizationAssociationRace`, which are education organization-scoped. But in Ed-Fi the `educationOrganizationId` on those records only reflects *where a district chose to record the data* (school, LEA, ESC, or SEA) — it is not a claim that a student's race differs by org. OneRoster's `demographics` object has no per-org dimension: race/ethnicity/sex/birth are properties of the person. So the view computes **one canonical demographic set per `studentUSI`**, aggregating across *all* of that student's SEOA records regardless of org level (`student_edorg`/`student_race` group by `studentUSI` alone), and joins it onto each `(student, school)` row by `studentUSI`. The same values are therefore replicated onto every school row a student has.

Consequences of this design:

- **The org level of the SEOA record is irrelevant.** School-, LEA-, ESC-, and SEA-level records are all picked up uniformly. There is no need to walk the org hierarchy (school → LEA → ESC → SEA), and no student's demographics are dropped just because a district records them above the school level. This is why `student_school` no longer needs to carry `localEducationAgencyId`.
- **No ghost rows.** Because rows are keyed only by `schoolId` (never by the SEOA org id), every `sourcedId` resolves to a `user`. A student with no `studentSchoolAssociation` still gets a single row keyed `md5('STU-'+studentUniqueId)`, matching that student's single `users` row.
- **Values are internally consistent per student.** The same student reports identical race/ethnicity at every school they attend.
- **Dual enrollment produces one row per school, all carrying the same values.** A student enrolled at more than one school has multiple `student_school` rows, so `student` fans out to one demographics row per `(student, school)` — each with a distinct `schoolId`-keyed `sourcedId` that matches that school's `users` row, and each carrying the student's single canonical demographic set. This is the case the earlier org-scoped approach got wrong: a student enrolled at School A (whose LEA recorded the SEOA) and School B (whose LEA did not) got demographics on the School A row and blanks on the School B row; person-level resolution gives both rows the same values. Because `educationOrganizationId` differs per row, `AuthorizationQueryService` still scopes each caller to only the school(s) they may see. (Re-enrollments at the *same* school collapse via `select distinct` in `student_school`, so they do not duplicate a row.)
- **Conflict resolution is union-based.** When a student's SEOA records genuinely disagree (a source data-quality issue) — most visibly across a dual enrollment where two different LEAs recorded different race — the values are unioned: `bool_or` on Hispanic/Latino (any `true` wins) and `MAX CASE` on each race flag independently, with `demographicRaceTwoOrMoreRaces` derived from the distinct mapped-race count. A student can therefore show more race flags than any single SEOA record held, and both of a dual-enrolled student's rows show the same unioned set. This is a deliberate, deterministic resolution; if a deployment needs a "nearest org wins" rule instead (no cross-org union), the `student_edorg`/`student_race` CTEs would need per-org selection logic and the org-hierarchy joins that this design otherwise avoids.

Race flags come from `studenteducationorganizationassociationrace` mapped via `RaceDescriptor`, aggregated to an array; each OneRoster race flag is `array @> [...]` membership. **Race/ethnicity flags are emitted as the literal strings `'true'`/`'false'`, not JSON booleans**, per the OneRoster spec. `demographicRaceTwoOrMoreRaces` is true when the mapped-race array length > 1; `hispanicOrLatinoEthnicity` from `bool_or` over associations. `sex` via `SexDescriptor` mapping; `countryOfBirthCode`/`stateOfBirthAbbreviation` read the descriptor `codevalue` directly (no mapping). `dateLastModified = greatest(student, edorg lastmodified)`.

### `enrollments` ← `staffSectionAssociation`, `studentSectionAssociation`, `sections`

Staff and student section associations are `UNION ALL`-ed. `sourcedId = md5(personUniqueId-<section natural key>-beginDate)` — **`beginDate` is included so re-enrollments produce distinct rows**. Staff enrollments prefix the hash input with `'STA-'` (`md5('STA-'+staffUniqueId-…)`) so a staff member and a student who share a unique ID, section, and `beginDate` cannot get the same `sourcedId`. `role` is `'teacher'` (staff) or `'student'`. For staff, `primary` is derived from the Ed-Fi `ClassroomPositionDescriptor` via the `oneroster12/ClassroomPositionDescriptor` crosswalk (`'Teacher of Record'` → `TRUE`; other positions → `FALSE`), defaulting to `'false'` when the position is missing or unmapped; for students it is always `'false'`. The `user` href is keyed `md5('STA-'/'STU-'+uniqueId-schoolId)` to match the `users` view's school-scoped `sourcedId`.

Nuance: `endDate` is optional in Ed-Fi for both associations, and `beginDate` is optional for staff on Data Standard 4.0. When filtering `/enrollments`, the API treats a missing `endDate` as open-ended: `endDate>=`/`>` also match enrollments with no `endDate` (still active). A missing `beginDate` is not open-ended, since it means the start is unknown; clients check those enrollments against the class's session dates. Other operators, and every `beginDate` comparison, don't match a missing value. Date values on these two filters must be `YYYY-MM-DD`, since the views store dates as `YYYY-MM-DD` text. Both engines index (`beginDate`, `endDate`) for these filters.

### `orgs` ← `schools`, `localEducationAgencies`, `stateEducationAgencies`

Three levels `UNION ALL`-ed with `type` = `'school'` / `'district'` / `'state'`. `sourcedId = md5(id::text)` for each level. `parent` points up the hierarchy (school→LEA→SEA); `children` is a JSON aggregate pointing down (schools under an LEA, LEAs under an SEA). `name` from `nameOfInstitution`.

### `users` ← `staffs`, `students`, `contacts`, school/section associations

The most complex view — students, staff, and parents (`edfi.contact`) `UNION ALL`-ed. Key nuances:

- **`sourcedId`** is school-scoped where possible: `md5('STU-'/'STA-'/'PAR-'+uniqueId[-schoolId])`.
- **Per-school rows / primary-org tagging.** A person can associate with many schools. Students and staff emit `one row per associated school` (`distinct (studentusi, schoolid)` / `distinct (staffusi, schoolid)`), so the school-scoped `sourcedId` resolves for every school they are enrolled or assigned at — and re-associations don't duplicate the row. Contacts emit a single row keyed to their primary org. The `*_primary_org` CTEs no longer key the staff/student row; they tag each org `primary`/`secondary` in the `roles` array (and key the single contact row).
- **`roles` are deduped per org.** The `roles` array carries one entry per distinct associated org — the `*_orgs`/`contact_orgs` sources are deduped to one row per `(person, school)` (for staff, `staff_school_role` resolves a single role per school) before aggregation, so a re-enrollment (or a contact linked to two students at the same school) does not emit duplicate org entries. On both engines the array is built set-based (PostgreSQL `json_agg … GROUP BY`; **MSSQL** `STRING_AGG` over the deduped orgs with the primary school precomputed), replacing an earlier per-row correlated `FOR JSON` subquery on MSSQL (ONEROSTER-107).
- **MSSQL refresh is fully materialized (performance, ONEROSTER-107).** `sp_refresh_users` builds each intermediate into indexed `#temp` tables — the `student_*`/`staff_*`/`contact_*`(`parent_*`) sets, the staff-classification chain, and the per-type roles aggregates (`#student_orgs_agg`, `#staff_orgs_agg`, `#parent_roles`) — then runs three independent `INSERT`s (student/staff/parent) into a staging table. The old single `WITH … UNION ALL … INSERT` didn't scale on large ODSs: because **SQL Server does not materialize CTEs**, the staff-classification chain was re-expanded as a correlated subquery per staff row, producing a ~10¹²-row cardinality mis-estimate and a multi-terabyte sort grant that spilled tempdb; materializing each step gives the optimizer real row counts. The staging table loads as a **heap** with a `UNIQUE NONCLUSTERED` index added _after_ load, since a clustered PK on the random `md5` `sourcedId` sorts and page-splits the wide (`NVARCHAR(MAX)`) rows on every insert — a cost that grows with row count. PostgreSQL's materialized view already computes these once (multiply-referenced CTEs are materialized), so it needs no equivalent change.
- **Staff role is resolved per `(staff, school)`** (`staff_school_role`) = mapped `StaffClassificationDescriptor`, taking any mapped school-level assignment first, then the LEA-level one. The two levels are resolved separately, so an LEA role such as `districtAdministrator` never outranks a mapped school role. **Several mapped classifications at the same level resolve by explicit rank (ONEROSTER-168)**, highest first: `districtAdministrator`, `principal`, `siteAdministrator`, `teacher`, `counselor`, `aide`, then any other role a host maps, alphabetically. The rank lives in a `role_rank` VALUES list (`#role_rank` on MSSQL); each mapped role gets a sort key of its rank digit plus its name, so `MIN` over the keys picks the winner and still ignores unmapped `NULL`s. `principal` ranks above `siteAdministrator` because `School Administrative Support Staff` (clerical) maps to `siteAdministrator`; `teacher` ranks above `counselor` and `aide` so a teacher with a second, support classification stays a teacher, consistent with their enrollments and `/teachers`. (Alphabetical order used to make Teacher + Instructional Aide an `aide`.) MSSQL's `#staff_class_map`, which collapses a value mapped to several roles, uses the same rank. With no mapped classification the role defaults to `'teacher'` when the staff member has a section association **at that school** (`teaching_staff` is keyed by `(staffusi, schoolid)`); failing that, it falls back to the staff member's overall role (`staff_role`: their highest-ranked classification across all schools, an unmapped one counting as `'teacher'` when they teach any section — the single role every school used before roles were per school), and is `NULL` only when that is `NULL` too: no mapped classification and no section at any school. **Staff rows with a `NULL` role are left out** (OneRoster requires `role`). Because a school's role falls back to the overall role, a staff member's roles are either all resolved or all `NULL`, so the filter drops the whole user, never single `roles[]` entries. Restricted tokens already hid these staff (`AuthorizationQueryService` filters on `role`); the filter makes full-access tokens match (ONEROSTER-118). Each school-scoped staff row's top-level `role` and `metadata.edfi.staffClassification`, and each org's `roles[].role`, carry that school's own role — a staff member who is a teacher at one school and an administrator at another is not collapsed to a single role (identically on both engines).
- **Staff with no school association** (e.g. a superintendent assigned only to the district) get their role from their `StaffEducationOrganizationAssignmentAssociation` to an LEA (`district_staff_role` / `#district_staff_role`): one row per LEA whose classification maps (highest-ranked if several), with `educationOrganizationId` = the LEA, `sourcedId = md5('STA-'+staffUniqueId+'-'+leaId)` and a single `roles[]` entry whose org is the district. Ed-Fi education organization IDs are unique across schools and LEAs, so these keys can't collide with school-keyed rows. Staff with no school and no mapped district classification have no row — including staff who have section associations but no `StaffSchoolAssociation` (Ed-Fi doesn't require one), and staff whose only assignment is to a school; their roles would come from a school, which they don't have. A staff member *with* a school association never gets a district row: an assignment to a different LEA than their schools' doesn't add a role (step 2 only reads the school's own LEA). Both cases were already excluded for every client in v1.0.2. Internally `staff_orgs` carries `orgid` (a school or LEA ID) instead of `schoolid`. District-scoped tokens see these staff (the LEA is in their accessible orgs and `EducationOrganizationIdToStaffUSI` covers LEA assignments); school-scoped tokens don't.
- **Students and contacts with no school association are left out** (ONEROSTER-118): their role comes from a school (`roles[]` is built from `student_orgs` / `contact_orgs`), so without one they would have no `roles`, which OneRoster requires. The student and contact selects inner-join their school (`student_orgs` / `contact_primary_org`). District- and school-scoped tokens already excluded them (`educationOrganizationId` is null); this makes full-access tokens match, and lets `swagger.yml` mark `roles` required.
- **`userIds`** prepends the canonical `{studentUniqueId|staffUniqueId|contactUniqueId}` to the student or staff identification codes whose system is mapped to `TRUE` through `oneroster12/StudentIdentificationSystemDescriptor` / `StaffIdentificationSystemDescriptor`. Defaults: students State, District, School, Local, Student Number; staff State, District, School. Systems mapped to `FALSE` (SSN, Medicaid, Drivers License and the other government, health and credential IDs) or not mapped at all (including custom district values) are never returned. A value mapped to both `TRUE` and `FALSE` is treated as `FALSE`: `mappedValue` is part of the mapping key, so adding a `FALSE` mapping through the Ed-Fi API hides a system even while the seeded `TRUE` row remains. Unlike the other mappings, an unmapped value is excluded rather than `NULL`, so a host must map a custom system to `TRUE` before it appears. Write access to `descriptorMappings` through the Ed-Fi API therefore controls whether sensitive identifiers can be exposed.
- **Email / `username`.** Students prefer `Home/Personal`, staff prefer `Work`; staff emails are additionally regex-validated and de-duplicated. Rows with `donotpublishindicator` are excluded. `username` falls back to `''` when no email exists.
- **Grade level** (students) = latest by `entryDate` via `row_number()`.

## Subset endpoints

These are not separate objects — `oneRosterController.js` serves them from a base object with a fixed `extraWhere` filter:

| Endpoint | Source object | Filter |
|---|---|---|
| `schools` | `orgs` | `type='school'` |
| `students` | `users` | `role='student'` |
| `teachers` | `users` | `role='teacher'` |
| `terms` | `academicsessions` | `type='term'` |
| `gradingPeriods` | `academicsessions` | `type='gradingPeriod'` |

## Engines & refresh

- **PostgreSQL** — each entity is a `materialized view`. A `UNIQUE` index on `sourcedId` is required so the view can be refreshed `CONCURRENTLY`; additional indexes back authorization filters. Refresh is scheduled via `cronService.js` (pg-boss).
- **MSSQL** — each entity is a physical **table** populated by a `sp_refresh_<entity>` stored procedure (same logic as the pg view). `oneroster12.sp_refresh_all` (`orchestration/master_refresh.sql`) runs them in dependency order — `academicsessions, orgs, courses, classes, demographics, users, enrollments` — logging to `refresh_history`/`refresh_errors`, with a 10-minute debounce (`@ForceRefresh`/`@SkipOnError` flags). Scheduled via SQL Agent (`orchestration/sql_agent.sql`).

## Data Standard versions

Artifacts are versioned (`standard/4.0.0`, `standard/5.2.0`, `standard/6.1.0`). The mapping _shape_ is the same across versions, but source table/column availability differs by Data Standard. Edit the artifacts under the version(s) you support; the deploy scripts (`standard/deploy-{mssql,pgsql}.js`) target a chosen version.

## When changing a mapping

1. Edit the entity file under **both** `pgsql/core/` and `mssql/core/` (the MSSQL change is in the `sp_refresh_<entity>` procedure body).
2. If it involves a descriptor enum, prefer adding rows to `02_descriptorMappings.sql` over view logic.
3. If you change a `sourcedId` formula, update every place that references that entity (other views' `href`/`sourcedId` builders).
4. Update the matching QueryService config and the README endpoint/source table.
5. Re-deploy and refresh; verify with the comparison tests in `tests/`.
