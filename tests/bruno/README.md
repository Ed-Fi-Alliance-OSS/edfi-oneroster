# Bruno API Tests for Ed-Fi OneRoster

This directory contains Bruno collections and scripts for running end-to-end
(E2E) API tests against the Ed-Fi OneRoster stack.

## Prerequisites

- Node.js 24 LTS (24.11.0) or later
- Bruno CLI (`@usebruno/cli`) installed globally or ad-hoc (see below)
- Docker and Docker Compose (for running the stack)
- PowerShell (for running the automation script)

## Directory Structure

- `bruno.json` — Bruno collection root file
- `tests/` — Bruno test cases for OneRoster endpoints
- `environments/` — Bruno environment files (e.g., `ci.bru`)
- `run-bruno-e2e.ps1` — PowerShell script to automate environment setup, health
  checks, test execution, and cleanup

## How to Run the E2E Tests

### 1. Install Dependencies

From the project root:

```powershell
npm install
```

#### Bruno CLI Installation (choose one):

- **Global install (recommended for local use):**

  ```powershell

  npm install -g @usebruno/cli

  ```

  Then use `bru` or `npx bru` in any terminal.

### 2. Run the E2E Test Script

From the project root, run the PowerShell script:

```pwsh
 ./tests/bruno/run-bruno-e2e.ps1 -Version 5.2.0 -NeedEnvironmentSetup
```

- `-Version` can be `6.1.0`, `5.2.0` or `4.0.0` (corresponds to the environment and
  stack version). `5.2.0` is the default
- `-NeedEnvironmentSetup` (optional) will start/initialize the Docker stack and
  wait for services to be healthy before running tests
- `-BuildImage` (optional) builds the OneRoster image from the local `Dockerfile`
  before starting the stack. When omitted, the pre-built image referenced by the
  `ONEROSTER_IMAGE` environment variable is used (defaulting to
  `edfialliance/one-roster-api:pre`)
- `-InstallType` can be SingleTenant or MultiTenant. The default is SingleTenant
- When -InstallType MultiTenant is used, the script starts the multi-tenant
  stack, uses the multi-tenant environment file, and runs Bruno tests against
  Tenant1 and Tenant2 automatically

### 3. What the Script Does

- Sets up environment variables and keys
- Starts Docker containers for the Ed-Fi OneRoster stack
- Waits for API endpoints to be healthy
- Runs all Bruno tests in the collection using the correct environment
- Writes a JUnit report for each Bruno run to `results/` (`bruno.xml`, or
  `bruno-tenant1.xml` and `bruno-tenant2.xml` for MultiTenant). The folder is
  cleared at the start of each run and is not tracked by git
- Stops and cleans up all services after tests complete

In CI, the `bruno-e2e` job publishes these reports as a "Bruno E2E Results" check
on the pull request, one per matrix combination, listing each test by name with
its result. Each request is listed with its folder path, e.g.
`scopes › roster-readonly › roster.readonly access`, so requests with the same name
in different folders stay distinct. Skipped requests are listed as skipped. The check isn't created for
pull requests from forks, which only get a read-only token; the job log is the
only output there.

### Run Bruno Tests Manually (Docker Environment)

> **Note:** All required environment setup (databases, Docker containers,
> environment files, and any necessary configuration) must be in place and
> running before executing the tests. The PowerShell script automates this, but
> if running manually, ensure all dependencies are started and configured.

If you want to run Bruno tests directly (without the PowerShell script):

```powershell
cd tests/bruno
bru run . --env-file environments/local.bru -r --insecure --sandbox developer
# Or, if bru is not installed globally:
npx bru run . --env-file environments/local.bru -r --insecure --sandbox developer
```

`--insecure` accepts the stack's self-signed certificate and `--sandbox developer`
is needed by the scope tests (see [OAuth scope access tests](#oauth-scope-access-tests)).

## Running the Application Locally (Host Machine) and Using Bruno

You can run the Ed-Fi OneRoster application stack locally on your host machine
(outside Docker) for development and testing. In this case, you must ensure all
required services (database, API, etc.) are running and accessible.

To use Bruno for API testing against your local environment:

- Edit `environments/local.bru` to set the required variables (client IDs,
  secrets, URLs, etc.).
- You can use environment variable placeholders (e.g.,
  `{{process.env.LEA_KEY}}`) or set the values directly (e.g., `leaClientId:
  "your-lea-key"`).
- If using environment variables, set them in your shell before running Bruno
  tests:

  ```powershell
  $env:LEA_KEY="your-lea-key"
  $env:LEA_SECRET="your-lea-secret"
  # ...set other variables as needed
  cd tests/bruno
  bru run . --env-file environments/local.bru -r --insecure --sandbox developer
  ```

- If you set the values directly in `local.bru`, no environment variables are
  needed.

> **Note:**
> The `local.bru` file is not meant to be committed with secrets. Leave
> sensitive values empty or as placeholders and document for users to fill them
> in.

## Pagination and `MAX_PAGE_SIZE`

The API caps a single collection response at `MAX_PAGE_SIZE` records (500 when
unset; no upper bound, though values above 10000 log a startup warning). A larger
`limit` is clamped, not rejected — the request still returns HTTP 200 OK, just
with fewer records than asked for.

The E2E environment files (`environments/*.env`) set `MAX_PAGE_SIZE=10000` — the
recommended maximum — so the per-endpoint `list` requests can retrieve an entire
view in one call. The deployment examples under `stack/` deliberately keep the
safe 500 default — that higher ceiling is for testing, not for real deployments.

The Bruno environments expose the same value as the `maxPageSize` variable
(`{{process.env.MAX_PAGE_SIZE}}`), so the clamp assertions follow whatever the
API is configured with — change it in one place and both sides stay consistent.
Running against a stack started from a `stack/` env file (ceiling 500) works too:
the `list` requests are clamped and still pass, and `fetch all pages` skips its
total comparison when it detects the baseline was truncated.

The `tests/oneroster/pagination` folder covers the parameter contract:

- default page size (100) when `limit` is omitted
- explicit `limit` honored, `offset` advancing the page
- oversized `limit` clamped to the ceiling
- malformed `limit` / `offset` returning HTTP 400 in the `imsx_*` envelope
- `fetch all pages` — walks `offset` in 100-record pages until the view is
  drained, then asserts no duplicates and that the total matches the
  single-request baseline. This is the pattern integrators must use against a
  capped API, and it works regardless of `MAX_PAGE_SIZE`. The request fetches
  the first page and its tests fetch the rest with `bru.sendRequest`, so it is
  one entry in the test report. It stops after 200 pages as a safety valve.

## Get-by-id tests

The `tests/oneroster/by-id` folder covers `GET /{resource}/{id}` on all 12
rostering endpoints (ONEROSTER-91). It has a single request whose tests call
`runByIdChecks` from `lib/by-id.js` with the full-scope `lea-odsApiToken`. Each
check is its own named test in the report:

- `by-id › classes/{id} → 200`: the first record of the collection (`?limit=1`),
  fetched by its `sourcedId`, comes back with only the spec wrapper key (`class`,
  `user`, `demographics`, …) holding the same record the collection returned.
- `by-id › classes/{unknown id} → 404`: a well-formed id that matches nothing
  returns 404 in the `imsx_*` envelope, with no record.
- `by-id › students/{teacher id} → 404`: a filtered endpoint doesn't return a
  record of another sub-type. terms and gradingPeriods get a semester id, schools a
  district id, students a teacher id and teachers a student id.

The wrapper keys and the sub-type pairs are in `lib/by-id.js`. The collection keys
come from `lib/access-matrix.js`.

The E2E data sets have no terms or grading periods (the Grand Bend sessions all map
to `semester`), so when `/terms` or `/gradingPeriods` is empty its valid-id check is
reported as `by-id › terms/{id} → skipped, no terms in this data set`. Every other
collection must have at least one record, including a semester and a district.

## OAuth scope access tests

The `tests/scopes` folder checks that each OneRoster scope grants exactly the
endpoints the OneRoster 1.2 Rostering spec (section 4.3.3) allows. It runs after
the other folders. Each subfolder covers one scope set, and its `docs` block names
the Jira test ticket it implements.

### Data-driven pattern

Each scope subfolder (`roster-readonly/`, `roster-core-readonly/`,
`roster-demographics-readonly/`, `no-scope/`) has a single request:

1. The request asks for an LEA token limited to the scope set. `no-scope/` leaves
   `scope` out of the token request; an unknown scope string would be rejected by
   the ODS with 400 `invalid_scope` and never reach the OneRoster API.
2. Its tests call `runAccessMatrix`, which checks that the token holds exactly the
   requested scopes (none, for `no-scope/`), then calls every endpoint in
   `lib/access-matrix.js` and creates
   one named test per endpoint, e.g. `roster-demographics.readonly › users → 403`.
   If the token request fails, only the token test is reported and the endpoints
   are skipped.
3. A 200 must return the endpoint's collection. A 403 must return the `imsx_*`
   error envelope, with a description that mentions the scope, and no data.
   Failure messages include the endpoint, the status and the start of the body.

The shared code lives in `lib/`:

- `lib/access-matrix.js` — the scope URIs, each endpoint's collection key and the
  scopes that grant it, and `expectedStatus(scopes, endpoint)`. This is the only
  place the access rules are written down. Access is denied unless a scope grants
  it, so an empty scope set expects 403 everywhere.
- `lib/assertions.js` — `expectAllowed`, `expectForbidden` and `expectNotFound`, plus
  `describe`, which formats the endpoint, status and start of the body for messages.
- `lib/request.js` — `sendRequest(bru, { method, url, token, body, headers })`, a
  general helper around `bru.sendRequest` that returns `{ status, body }` for any
  status. `method` defaults to `GET`; `token`, `body` and `headers` are optional.
  Other script-driven tests can use it too.
- `lib/scope-access.js` — `runAccessMatrix(test, expect, bru, { label, scopes, res })`,
  the token check and the per-endpoint loop. `scopes` are keys of `SCOPES` in
  `lib/access-matrix.js`, e.g. `['rosterDemographics']`, and `res` is the token
  response.
- `lib/by-id.js` — `runByIdChecks(test, expect, bru, { token })`, the get-by-id
  checks (see [Get-by-id tests](#get-by-id-tests)).

To add a scope set, copy one of the subfolders, rename the folder and
the request, and change the requested `scope` in the body and the `label` and
`scopes` passed to `runAccessMatrix`. Don't add expected statuses to the request;
if the spec changes, change `lib/access-matrix.js`.

Things to know when working on these tests:

- **Sandbox.** The tests need Bruno's developer sandbox. In the default safe
  sandbox, `bru.sendRequest` drops the body of a non-2xx response, so the 403
  envelope can't be checked. The E2E script passes `--sandbox developer` for the
  whole run. Pass it too when you run `bru` yourself, and in the desktop app pick
  the Developer Mode sandbox for the collection.
- **`require` paths.** In a `.bru` file, `require('./lib/scope-access.js')`
  resolves from the collection root (`tests/bruno/`), not from the `.bru` file.
  Paths relative to the file (`../../lib/...`) and paths without `./` (`lib/...`)
  fail. Inside `lib/`, a module requires its neighbors relative to itself
  (`require('./access-matrix.js')`).
- **Token limit.** The ODS allows 15 active tokens per client within 30 minutes.
  Get one token per scope set, not one per endpoint. Running the suite several
  times in a row locally can still hit `429 Too Many Tokens`; wait for the old
  tokens to expire.
- **Run order.** In a recursive run, a subfolder runs before the requests next to
  it, whatever their `seq`.

The scope URIs are also collection variables in `collection.bru`
(`scopeRoster`, `scopeRosterCore`, `scopeRosterDemographics`), used in the
token request bodies. Each token stays inside its request, so the full-scope
`lea-odsApiToken` used by the other folders is left untouched.

## LEA client access tests

The `tests/lea-client` folder calls `academicSessions`, `orgs`, `courses` and
`classes` with the LEA token from the `oauth` folder and checks that each returns
HTTP 200 and exactly the expected number of records. Its single request runs
`runLeaBaselines` from `lib/lea-baselines.js`, which reports each endpoint as its
own named test, e.g. `lea client › classes → 1954 records`.

The expected counts are per data set, so each E2E env file
(`environments/*.env`) sets them next to `MAX_PAGE_SIZE`:

```text
LEA_ACADEMIC_SESSIONS_TOTAL=13
LEA_ORGS_TOTAL=7
LEA_COURSES_TOTAL=84
LEA_CLASSES_TOTAL=1954
```

The Bruno environments expose them as `leaAcademicSessionsTotal`, `leaOrgsTotal`,
`leaCoursesTotal` and `leaClassesTotal`. When a value is missing, the test fails
and reports the count the run returned, which is how a new data set gets its
baseline. Each call asks for `maxPageSize` records, so a baseline larger than
`MAX_PAGE_SIZE` fails rather than being compared with a truncated page.

## Troubleshooting

- Ensure Docker is running and ports are available
- If `fetch all pages` fails with `self-signed certificate` when you run `bru`
  manually against the Docker stack, add `--insecure`. Requests sent from
  scripts with `bru.sendRequest` only skip the TLS check with that flag. The
  E2E script already passes it
- If you see 'You can run only at the root of a collection', make sure you are in the directory with `bruno.json` when running `bru`
- For CLI version issues, check your global install with `bru --version` or ensure your CI workflow installs Bruno CLI before running tests

## References

- [Bruno CLI Documentation](https://www.usebruno.com/docs/cli/overview)
- [Ed-Fi OneRoster Documentation](https://ed-fi.org/)
