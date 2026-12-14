# Ed-Fi OneRoster

[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/Ed-Fi-Alliance-OSS/edfi-oneroster/badge)](https://securityscorecards.dev/viewer/?uri=https://github.com/Ed-Fi-Alliance-OSS/edfi-oneroster)

This app serves a OneRoster 1.2 API from data in an Ed-Fi ODS (Data Standard 4.0, 5.x, and 6.1).

## Data Standard Support

* **Ed-Fi Data Standard 6.1**
* **Ed-Fi Data Standard 5.x (5.0, 5.1, 5.2)**
* **Ed-Fi Data Standard 4.0**

## Documentation

* [Docker testing](stack/README.md) - Full stack docker deployment guide
* [Testing Guide](tests/README.md) - Performance and compatibility testing
* [Database Design](docs/design/database_abstraction_design_knex.md) - Knex.js abstraction layer
* [OneRoster View Mappings](docs/design/oneroster-view-mappings.md) - How each `oneroster12` view is built from the Ed-Fi ODS, with mapping rules and nuances
* [Extending Metadata with Custom Fields](docs/extending-metadata-with-custom-fields.md) - Post-refresh hook for adding custom fields to OneRoster `metadata`
* [IIS Deployment](docs/IIS_Installation_Guide.md) - Windows/IIS hosting guide
* [Local Development Guide](docs/local-development-guide.md) - Environment setup, database schema deployment, running natively, and API validation

### Implemented OneRoster 1.2 Endpoints

The following GET endpoints are fully implemented:

| Endpoint | Ed-Fi Source |
|---|---|
| `/ims/oneroster/rostering/v1p2/academicSessions` | `sessions`, `schools`, `schoolCalendars` |
| `/ims/oneroster/rostering/v1p2/academicSessions/{id}` | — |
| `/ims/oneroster/rostering/v1p2/classes` | `sections`, `courseOfferings`, `schools` |
| `/ims/oneroster/rostering/v1p2/classes/{id}` | — |
| `/ims/oneroster/rostering/v1p2/courses` | `courses`, `courseOfferings`, `schools` |
| `/ims/oneroster/rostering/v1p2/courses/{id}` | — |
| `/ims/oneroster/rostering/v1p2/demographics` | `students`, `studentEdOrgAssn` (DS 4.0/5.x); `students`, `studentDemographics` (DS 6.1) |
| `/ims/oneroster/rostering/v1p2/demographics/{id}` | — |
| `/ims/oneroster/rostering/v1p2/enrollments` | `staffSectionAssn`, `studentSectionAssn`, `sections` |
| `/ims/oneroster/rostering/v1p2/enrollments/{id}` | — |
| `/ims/oneroster/rostering/v1p2/orgs` | `schools`, `localEducationAgencies`, `stateEducationAgencies` |
| `/ims/oneroster/rostering/v1p2/orgs/{id}` | — |
| `/ims/oneroster/rostering/v1p2/users` | `staffs`, `students`, `contacts`, section/school associations |
| `/ims/oneroster/rostering/v1p2/users/{id}` | — |
| `/ims/oneroster/rostering/v1p2/schools` | Subset of `orgs` |
| `/ims/oneroster/rostering/v1p2/schools/{id}` | — |
| `/ims/oneroster/rostering/v1p2/students` | Subset of `users` |
| `/ims/oneroster/rostering/v1p2/students/{id}` | — |
| `/ims/oneroster/rostering/v1p2/teachers` | Subset of `users` |
| `/ims/oneroster/rostering/v1p2/teachers/{id}` | — |
| `/ims/oneroster/rostering/v1p2/gradingPeriods` | Subset of `academicSessions` |
| `/ims/oneroster/rostering/v1p2/gradingPeriods/{id}` | — |
| `/ims/oneroster/rostering/v1p2/terms` | Subset of `academicSessions` |
| `/ims/oneroster/rostering/v1p2/terms/{id}` | — |

A provisional assessment registration service can be added with `ASSESSMENT_ROSTERING_ENABLED=true` (off by
default; Data Standard 5.2 and later). It follows a draft 1EdTech specification, so its paths, scopes and
fields may change. See [Assessment registration mappings](docs/design/assessment-rostering-mappings.md).

| Endpoint | Ed-Fi Source |
|---|---|
| `/ims/oneroster/assessment-registration/v1p0/assessments` | `assessments` |
| `/ims/oneroster/assessment-registration/v1p0/assessments/{id}` | — |
| `/ims/oneroster/assessment-registration/v1p0/assessments/{id}/assessmentOfferings` | — |
| `/ims/oneroster/assessment-registration/v1p0/assessmentOfferings` | `assessmentAdministrations`, `assessmentAdministrationParticipations` |
| `/ims/oneroster/assessment-registration/v1p0/assessmentOfferings/{id}` | — |
| `/ims/oneroster/assessment-registration/v1p0/assessmentOfferings/{id}/assessmentEnrollments` | — |
| `/ims/oneroster/assessment-registration/v1p0/assessmentEnrollments` | `studentAssessmentRegistrations` |
| `/ims/oneroster/assessment-registration/v1p0/assessmentEnrollments/{id}` | — |

See the [OneRoster 1.2 specification](https://www.imsglobal.org/spec/oneroster/v1p2) for field definitions and filter syntax.

**Supported query parameters on all list endpoints:**

| Parameter | Example | Description |
|---|---|---|
| `limit` / `offset` | `?limit=100&offset=0` | Pagination |
| `sort` / `orderBy` | `?sort=familyName&orderBy=asc` | Sorting |
| `filter` | `?filter=familyName='jones'` | Server-side filtering |
| `fields` | `?fields=givenName,familyName` | Field selection |

## Legal Information

Copyright (c) 2025 1EdTech Consortium, Inc. and contributors.

Licensed under the [Apache License, Version 2.0](LICENSE) (the "License").

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See the License for the
specific language governing permissions and limitations under the License.

See [NOTICES](NOTICES.md) for additional copyright and license notifications.
