# Full Stack Docker Setup

This directory provides **sample Docker Compose configuration files** to
demonstrate setting up Ed‑Fi OneRoster and the supporting Ed‑Fi ODS/API stack in
containers. **These files are intended for demo purposes only and are not
intended for production use.**
It contains:

- Compose definitions that describe the database tier, the Ed-Fi v7 API, NGINX,
  and the OneRoster Node.js service.
- PowerShell helpers that standardize how the stack is started and stopped.
- Version-specific `.env` files that capture the image tags, credentials, and
  OneRoster-specific configuration.

For lightweight dev workflows that run only the OneRoster API against a
pre-existing database, see `docker-compose.dev.yml` and
`docker-compose.dev-dual.yml` in the repo root.

## Prerequisites

- Docker Engine with Docker Compose support (Docker Desktop must be running)
- PowerShell 7+ (`pwsh`)
- OpenSSL and a Bash shell for generating certificates (Git Bash on Windows
  includes both)

On Linux and macOS, use `pwsh` to run the `.ps1` scripts directly; there is no
separate `.sh` entrypoint for starting/stopping this stack.

You do not need to install NGINX, PostgreSQL, SQL Server, or the Ed-Fi ODS/API
on the host. They all run as containers. You also do not need the steps from
the [Local Development Guide](../docs/local-development-guide.md) (root `.env`,
`standard/deploy-*.js`). `start-services.ps1` covers them with its
`-InitializeAdminClients` and `-InitializeOneRosterViews` flags.

### ARM64 hosts (Windows on ARM, Apple Silicon)

Not every image in the stack has a `linux/arm64` build. Images without one run
under emulation, which is slow and can crash database containers. On Windows
on ARM it left `db-admin` refusing connections and Docker Desktop
unresponsive until a full restart.

| Stack | Images without an arm64 build | Runs natively on ARM64 |
| --- | --- | --- |
| `pgsql` 6.1.0 | none | Yes |
| `pgsql` 4.0.0 / 5.2.0 | `ods-api-db-admin:v2.3.2`, `ods-api-web-api:v7.3.2` | No |
| `mssql` (all versions) | SQL Server base image (`mcr.microsoft.com/mssql/server`) | No |

On an ARM64 machine, use the PostgreSQL 6.1.0 stack and keep `-Rebuild` so
the OneRoster image is built for your architecture. The published
`edfialliance/one-roster-api:pre` image is amd64-only. To test Data Standard
4.0 or 5.2, or SQL Server, use an x86-64 machine or VM. Docker Desktop shows
an "AMD64" warning on containers that run under emulation.

## Before you start

`start-services.ps1` starts and seeds the containers, but it does not prepare
certificates or configuration. Complete these steps first.

### 1. Generate the NGINX TLS certificates

NGINX mounts `stack/ssl/`, which ships with only the generator script. From a
Bash shell (Git Bash on Windows):

```bash
cd stack/ssl
./generate-certificate.sh
```

This creates `server.crt`, `server.key`, and `dhparam.pem`.

### 2. Create a working copy of the env file

Copy the example that matches your engine and data standard. Copies without
the `.example` suffix are git-ignored.

```bash
cp stack/pgsql/.env.5.2.0.example stack/pgsql/.env.5.2.0
```

Then edit the copy:

- **Passwords:** replace `POSTGRES_PASSWORD` and `PGADMIN_DEFAULT_PASSWORD`
  (PostgreSQL) or `SQLSERVER_PASSWORD` (MSSQL).
- **Bootstrap API clients:** set `LEA_KEY`, `LEA_SECRET`, `SCHOOL_KEY`, and
  `SCHOOL_SECRET` to values of your choosing. `-InitializeAdminClients`
  creates these clients, and you use them to request tokens.
- **`ODS_CONNECTION_STRING_ENCRYPTION_KEY`:** empty in the templates but
  required by OneRoster to resolve ODS connections. Generate one with
  `openssl rand -base64 32`.
- **Admin connection strings:** replace the password placeholders in
  `CONNECTION_CONFIG` (and, for PostgreSQL, `PG_BOSS_CONNECTION_CONFIG`) with
  the database password above. For MSSQL, also fill in `<your_sqlserver_user>`.
  Keep the host as `db-admin`, not `localhost`: inside the OneRoster
  container, `localhost` is the OneRoster container itself.
- **Optional: `POPULATED_KEY` / `POPULATED_SECRET`:** set these to the LEA
  key and secret to have Swagger UI pre-fill them. Leave them empty to enter
  credentials manually.

### 3. Provide real JWT signing keys

The templates contain truncated placeholder keys for
`SECURITY__JWT__PRIVATEKEY` and `SECURITY__JWT__PUBLICKEY`. They pass the
script's "keys present" check, but token validation fails with them. Use one
of these options:

- Run `start-services.ps1` with `-GenerateSigningKeys`. The generated keys are
  set in the shell environment, which overrides the env file. A new pair is
  generated on every run, so tokens issued before a restart stop working.
- Paste a real PEM key pair into the env file for keys that persist across
  restarts. Write each key on one line with `\n` for line breaks and keep the
  value in double quotes, as the templates do, for example
  `SECURITY__JWT__PUBLICKEY="-----BEGIN PUBLIC KEY-----\nMIIB...\n-----END PUBLIC KEY-----"`.
  Docker Compose converts `\n` to real newlines only inside double quotes.
  Without the quotes, the Ed-Fi ODS API fails at startup with `No supported key
  formats were found`. When the keys are in the env file, do not pass
  `-GenerateSigningKeys`, because it overrides them.

### 4. Start the stack

```powershell
cd stack
pwsh ./start-services.ps1 -EnvFile pgsql/.env.5.2.0 -Rebuild -GenerateSigningKeys `
     -InitializeAdminClients -InitializeOneRosterViews -DbType Postgres
```

For SQL Server, use an `mssql/` env file with `-DbType Mssql`.

The first start takes several minutes. The ODS database container restores
its template databases before it accepts connections, which took about five
minutes in testing, and `-InitializeOneRosterViews` waits for it (up to 15
minutes). The initialize flags are only needed on the first start, or after
`stop-services.ps1 -Purge`. Re-running them is safe.

### 5. Call the OneRoster API

Request a token from the Ed-Fi API with one of the bootstrap clients, and ask
for the OneRoster scopes. Without them, OneRoster responds with `403
Insufficient scope`:

```powershell
$p = 'https://purl.imsglobal.org/spec/or/v1p2/scope'
$body = @{
  grant_type    = 'client_credentials'
  client_id     = '<LEA_KEY>'
  client_secret = '<LEA_SECRET>'
  scope         = "$p/roster.readonly $p/roster-core.readonly $p/roster-demographics.readonly"
} | ConvertTo-Json
$token = (Invoke-RestMethod https://localhost/api/oauth/token -Method Post -Body $body `
  -ContentType 'application/json' -SkipCertificateCheck).access_token
Invoke-RestMethod 'https://localhost/oneroster-api/ims/oneroster/rostering/v1p2/orgs?limit=5' `
  -Headers @{ Authorization = "Bearer $token" } -SkipCertificateCheck
```

`-SkipCertificateCheck` is needed because the stack uses a self-signed
certificate. The URL segments `api` and `oneroster-api` come from
`ODS_API_VIRTUAL_NAME` and `ONEROSTER_API_VIRTUAL_NAME` in the env file.

## PowerShell entry points

### `start-services.ps1`

```powershell
pwsh ./start-services.ps1 -EnvFile <path> [-Rebuild] [-GenerateSigningKeys] [-InitializeAdminClients] [-InitializeOneRosterViews] [-DbType <Postgres|Mssql>] [-InstallType]
```

- Provisions the shared `edfioneroster-network` (if missing) and runs `docker
  compose up -d` across all compose files.
- `-Rebuild` forces a rebuild of the local OneRoster image from the repo root
  `Dockerfile` before containers start. Use this whenever you change OneRoster
  source code. When omitted, the stack uses the pre-built image specified by
  `ONEROSTER_IMAGE` in the env file (defaulting to
  `edfialliance/one-roster-api:pre`).
- `-EnvFile` is required and must point at the dotenv file for the stack you
  want to run. Relative paths are resolved from `stack/`.
- `-GenerateSigningKeys` creates ephemeral RSA keys via
  `public-private-key-pair.psm1` and injects them into the process environment.
  Use this for quick trials when you do not have `SECURITY__JWT__PRIVATEKEY` and
  `SECURITY__JWT__PUBLICKEY` set.
- `-InitializeAdminClients` copies `settings/bootstrap.sh` into the running
  `db-admin` container for PostgreSQL or `settings/bootstrap-mssql.sh` into the
  MSSQL admin container and executes it with `LEA_KEY`, `LEA_SECRET`,
  `SCHOOL_KEY`, and `SCHOOL_SECRET` taken from the selected `.env`. Use this to
  seed the test vendors/clients without recreating containers.
- `-InitializeOneRosterViews` runs the OneRoster SQL artifacts from
  `standard/{ONEROSTER_ARTIFACT_VERSION}/artifacts/{pgsql|mssql}/core` against
  the ODS database selected by `-DbType`. It reads `CONNECTION_CONFIG` (from the
  env file or the `CONNECTION_CONFIG` environment variable) to locate
  `EdFi_Admin`, queries the first record from `dbo.OdsInstances` to obtain the
  ODS connection string, and executes each `.sql` file in order against that ODS
  database. Use this after `-InitializeAdminClients` to bootstrap the OneRoster
  schema.
- `-DbType` controls which compose stack is used. `Postgres` (default) uses the
  `stack/pgsql` compose files and `Mssql` uses the compose files under
  `stack/mssql`.
- The script validates that JWT signing keys exist either in the environment,
  the chosen `.env`, or via `-GenerateSigningKeys` before invoking Docker
  Compose.
- `InstallType` can be `SingleTenant` or `MultiTenant`. The default is
  `SingleTenant`. When `-InstallType MultiTenant` is used, the script starts
  the matching multi-tenant stack for the selected `-DbType` and env file.

### `stop-services.ps1`

```powershell
pwsh ./stop-services.ps1 -EnvFile <path> [-Purge] [-DbType <Postgres|Mssql>] [-InstallType <SingleTenant|MultiTenant>]
```

- Runs `docker compose down --remove-orphans` across every compose file listed
  below using the provided env file.
- `-Purge` adds `--volumes --rmi all`, removing database volumes, named volumes,
  and images created by the stack (helpful when switching data standards or
  templates).
- `-EnvFile` is required and mirrors the flag in `start-services.ps1` so you
  can stop the exact stack you started.
- `-DbType` and `-InstallType` must match the stack you started so the script
  tears down the same compose files.

## Compose files

These three files are loaded together by the helper scripts (via repeated `-f`
flags) so they behave as a single logical stack.

| File | Purpose | Key services |
| --- | --- | --- |
| `edfi-services.yml` | Core Ed-Fi ODS/API dependencies. | `db-ods`, `db-admin`, `v7-single-api`, `swagger`, `pgadmin4` |
| `nginx-compose.yml` | HTTPS reverse proxy that fronts all APIs and terminates TLS using the templates under `stack/ssl`. | `nginx` |
| `oneroster-service.yml` | Builds and runs the OneRoster Node.js API, wiring it to the Ed-Fi ODS database and JWT issuer. Passes `ASSESSMENT_ROSTERING_ENABLED` from the env file (default `false`). | `oneroster-api` |

## Security baseline for custom compose files

If you replace or extend these sample compose files with your own, apply the
same least-privilege controls before running in shared, staging, or production
environments.

- Drop Linux capabilities by default (`cap_drop: [ALL]`) and add back only
  capabilities your container actually needs.
- Run workload containers as non-root users. Set `USER` in the Dockerfile and,
  when practical, enforce it in Compose with `user:`.
- Enable `security_opt: ["no-new-privileges:true"]` to prevent privilege
  escalation through setuid/setgid binaries.
- Apply restrictive runtime security profiles (seccomp, AppArmor, or SELinux)
  according to your host platform policy.
- Do not use `privileged: true`, avoid host namespaces (`pid: host`,
  `ipc: host`, `network_mode: host`), and avoid device mounts unless required.

Example service hardening (Node.js app):

```yaml
services:
  oneroster-api:
    build: ../
    user: appuser
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
```

For third-party images (database, reverse proxy, admin tools), validate vendor
guidance before dropping all capabilities to avoid startup regressions.

### Service highlights

- **db-ods** / **db-admin** – PostgreSQL containers seeded by
  `settings/init-databases.sh` and `settings/bootstrap.sh`. Credentials are
  sourced from `POSTGRES_USER` and `POSTGRES_PASSWORD`.
- **v7-single-api** – The Ed-Fi v7 Web API container. JWT details
  (`Security__Jwt__*`), feature flags, and health checks rely on the `.env`
  values.
- **swagger** – Bundled Swagger UI that points at the v7 API.
- **pgadmin4** – Optional DBA cockpit available on `127.0.0.1:5050` for local
  troubleshooting.
- **nginx** – Terminates TLS on `https://localhost:443` and routes traffic to
  the v7 API, OneRoster API, and Swagger virtual hosts using
  `settings/default.conf.template`.
- **oneroster-api** – Builds from the repo root (via the local Dockerfile),
  exposing `/health-check` for readiness and consuming OAuth/JWT settings listed
  below.

## Environment files

### Picking an env file

- `stack/pgsql/.env.6.1.0.example` – PostgreSQL defaults for Ed-Fi Data
  Standard 6.1.0.
- `stack/pgsql/.env.5.2.0.example` – PostgreSQL defaults for Ed-Fi Data
  Standard 5.2.0.
- `stack/pgsql/.env.4.0.0.example` – PostgreSQL defaults for Data Standard
  4.0.0.
- `stack/mssql/.env.6.1.0.example` – MSSQL defaults for Ed-Fi Data Standard
  6.1.0. Data Standard 6.x has no separate TPDM extension, so these set
  `TPDM_ENABLED=false`.
- `stack/mssql/.env.5.2.0.example` – MSSQL defaults for Ed-Fi Data Standard
  5.2.0.
- `stack/mssql/.env.4.0.0.example` – MSSQL defaults for Data Standard 4.0.0.
- Pass the file directly to the scripts using `-EnvFile`. Version-numbered
  working copies are git-ignored.

### Key sections and variables

| Section | Representative variables | Notes |
| --- | --- | --- |
| **Common DB credentials** | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT` | Shared across ODS, Admin, and the Node service. Match whatever is baked into the Ed-Fi images. |
| **Database engine options** | `DB_ENGINE` | Control whether OneRoster speaks to PostgreSQL or MSSQL. |
| **Pooling & TPDM** | `NPG_POOLING_ENABLED`, `NPG_API_MAX_POOL_SIZE_*`, `TPDM_ENABLED` | Tune Npgsql pooling and enable TPDM support in the Ed-Fi API images. |
| **Image tags & templates** | `ODS_DB_IMAGE_7X`, `ODS_DB_TAG_7X`, `ODS_API_TAG_7X`, `SWAGGER_TAG_7X`, `ADMIN_DB_TAG_7X` | Pin the Docker images for the Ed-Fi stack. Switch between populated/minimal templates by swapping values. |
| **OneRoster image** | `ONEROSTER_IMAGE` | Docker image used for the `oneroster-api` service. Defaults to `edfialliance/one-roster-api:pre`. Override to use a specific release tag (e.g. `edfialliance/one-roster-api:1.2.0`) or a locally built image. When running `start-services.ps1 -Rebuild`, the service is built from source, but `ONEROSTER_IMAGE` still determines the image name/tag that is built and started. |
| **URLs and hostnames** | `BASE_URL`, `ODS_API_VIRTUAL_NAME`, `ONEROSTER_API_VIRTUAL_NAME`, `DOCS_VIRTUAL_NAME` | Must stay aligned with the NGINX template so that TLS certificates and reverse-proxy routes resolve correctly. |
| **Database names** | `TARGET_DB`, `TEMPLATE_DB` | Used by the bootstrap scripts to clone populated templates into the working ODS. |
| **Ed-Fi API health checks** | `V7_SINGLE_API_HEALTHCHECK`, `SWAGGER_HEALTHCHECK_TEST` | Executed by Docker to mark containers healthy before dependent services start. |
| **JWT & OAuth** | `SECURITY__JWT__PRIVATEKEY`, `SECURITY__JWT__PUBLICKEY`, `OAUTH2_ISSUERBASEURL`, `OAUTH2_AUDIENCE`, `OAUTH2_PUBLIC_KEY_PEM` | Required for OneRoster to validate JWTs issued by the Ed-Fi API. Populate with PEM-formatted keys (newline-escaped). |
| **OneRoster app settings** | `PORT`, `DB_TYPE`, `API_BASE_PATH`, `CORS_ORIGINS`, `ONEROSTER_ARTIFACT_VERSION` | Tailor the Node service runtime and artifact set mounted from `/standard`. |
| **pg-boss (scheduled refresh)** | `PG_BOSS_CONNECTION_CONFIG`, `PGBOSS_CRON` | `PG_BOSS_CONNECTION_CONFIG` is the explicit PostgreSQL admin connection used for pg-boss job metadata. `PGBOSS_CRON` sets the refresh schedule (cron expression). Only relevant when `DB_TYPE=postgres`. |
| **Multi-tenancy & context routing** | `MULTITENANCY_ENABLED`, `ODS_CONTEXT_ROUTE_TEMPLATE`, `TENANTS_CONNECTION_CONFIG`, `CONNECTION_CONFIG`, `ODS_INSTANCES` | Control multi-tenancy support and ODS context routing. When `MULTITENANCY_ENABLED=true`, use `TENANTS_CONNECTION_CONFIG` to define multiple tenant databases (JSON). For single-tenant mode (default), use `CONNECTION_CONFIG` to specify the EdFi_Admin connection. `ODS_CONTEXT_ROUTE_TEMPLATE` enables context-based routing (e.g., `{schoolYearFromRoute:range(2026,2027)}`). `ODS_INSTANCES` optionally defines ODS connection strings directly in the environment instead of storing them in the EdFi_Admin database. |
| **Logging & TLS trust** | `LOGS_FOLDER`, `NODE_EXTRA_CA_CERTS`, `TRUST_PROXY` | `LOGS_FOLDER` is bind-mounted into `v7-single-api`; `NODE_EXTRA_CA_CERTS` points at the self-signed CA bundled under `compose/ssl`. `TRUST_PROXY` tells Express to trust forwarded headers from reverse proxies. |

>[!NOTE]
> The `start-services.ps1` check ensures
> `SECURITY__JWT__PRIVATEKEY`/`PUBLICKEY` exist before containers start. Either
> set them in the env file or run with `-GenerateSigningKeys` for a temporary
> pair.

### Multi-tenancy configuration

The OneRoster API supports both **single-tenant** and **multi-tenant** deployments:

#### Single-tenant mode (default)

Set `MULTITENANCY_ENABLED=false` and configure `CONNECTION_CONFIG` with your
EdFi_Admin database connection:

```env
MULTITENANCY_ENABLED=false
CONNECTION_CONFIG={"adminConnection":"host=db-admin;port=5432;username=postgres;password=<your_db_password>;database=EdFi_Admin;pooling=true;minimum pool size=10;maximum pool size=50;"}
```

#### Multi-tenant mode

Set `MULTITENANCY_ENABLED=true` and configure `TENANTS_CONNECTION_CONFIG` with a JSON
object mapping tenant names to their admin database connections:

PostgreSQL example:

```env
MULTITENANCY_ENABLED=true
TENANTS_CONNECTION_CONFIG={"Tenant1":{"adminConnection":"host=localhost;port=5432;database=EdFi_Admin_Tenant1;username=postgres;password=<tenant1_db_password>"},"Tenant2":{"adminConnection":"host=localhost;port=5432;database=EdFi_Admin_Tenant2;username=postgres;password=<tenant2_db_password>"}}
```

MSSQL example:

```env
MULTITENANCY_ENABLED=true
TENANTS_CONNECTION_CONFIG={"Tenant1":{"adminConnection":"server=localhost;database=EdFi_Admin_Tenant1;user id=sa;password=<tenant1_db_password>;encrypt=false"},"Tenant2":{"adminConnection":"server=localhost;database=EdFi_Admin_Tenant2;user id=sa;password=<tenant2_db_password>;encrypt=false"}}
```

#### Bypassing the database with `ODS_INSTANCES` (single-tenant mode)

`ODS_INSTANCES` lets you define ODS connection strings directly in the env file
instead of storing them in the EdFi_Admin database. Use this when your
deployment pipeline injects secrets via container environment variables or a
secret store, and you prefer not to keep connection strings in the database.

Each entry is keyed by `OdsInstanceId`. `ConnectionString` is required;
`ContextValueByKey` is only needed when `ODS_CONTEXT_ROUTE_TEMPLATE` is set.
Connection strings can be plain text or in the encrypted
`IV|CipherText|HMAC` format — the API detects and decrypts them automatically
using `ODS_CONNECTION_STRING_ENCRYPTION_KEY`.

PostgreSQL example (plain text):

```env
ODS_INSTANCES={"3":{"ConnectionString":"host=localhost;database=EdFi_Ods_2026;username=postgres;password=<pwd>","ContextValueByKey":{"schoolYearFromRoute":"2026"}},"4":{"ConnectionString":"host=localhost;database=EdFi_Ods_2027;username=postgres;password=<pwd>","ContextValueByKey":{"schoolYearFromRoute":"2027"}}}
```

MSSQL example (plain text):

```env
ODS_INSTANCES={"3":{"ConnectionString":"Server=localhost;Database=EdFi_Ods_2026;user id=sa;password=<pwd>;encrypt=false","ContextValueByKey":{"schoolYearFromRoute":"2026"}},"4":{"ConnectionString":"Server=localhost;Database=EdFi_Ods_2027;user id=sa;password=<pwd>;encrypt=false"}}
```

Leave `ODS_INSTANCES` empty (the default) to resolve ODS connections from
the EdFi_Admin database.

> [!NOTE]
> For multi-tenant deployments, define `OdsInstances` inside each tenant entry
> in `TENANTS_CONNECTION_CONFIG` instead of using `ODS_INSTANCES`. The
> per-tenant `OdsInstances` object follows the same schema.

#### ODS context routing

Enable context-based routing by setting `ODS_CONTEXT_ROUTE_TEMPLATE` to define
route patterns that map to different ODS contexts:

```env
ODS_CONTEXT_ROUTE_TEMPLATE={schoolYearFromRoute:range(2026,2027)}
```

This allows the API to route requests to different ODS instances based on the
school year or other contextual parameters in the URL. Leave empty to disable
context routing.

### PostgreSQL scheduled refresh (pg-boss)

When `DB_TYPE=postgres`, the OneRoster API uses [pg-boss](https://github.com/timgit/pg-boss)
to schedule periodic refresh of the OneRoster materialized views.

`PG_BOSS_CONNECTION_CONFIG` must be set explicitly to a PostgreSQL admin
connection so that the pg-boss backing store is stable across configuration
changes. Valid options:

- **Tenant admin DB** (multi-tenant mode) — point to one of the tenant admin databases
- **Same admin DB as `CONNECTION_CONFIG`** (single-tenant mode) — reuse the single admin connection
- **Dedicated pg-boss database** — use a separate database reserved solely for pg-boss job metadata

```env
# Single-tenant example — reuse the admin DB
PG_BOSS_CONNECTION_CONFIG={"adminConnection":"host=db-admin;port=5432;database=EdFi_Admin;username=postgres;password=<your_db_password>"}
PGBOSS_CRON=*/15 * * * *

# Multi-tenant example — point to a specific tenant admin DB
PG_BOSS_CONNECTION_CONFIG={"adminConnection":"host=db-admin;port=5432;database=EdFi_Admin_Tenant1;username=postgres;password=<your_db_password>"}
PGBOSS_CRON=*/15 * * * *
```

### Workflow

1. Copy the example env file that matches your target data standard and edit the
   values you care about (credentials, BASE_URL, image tags, keys). See
   [Before you start](#before-you-start) for the values that must change.
2. Ensure the required `.crt`, `.key`, and `.pem` files exist under
   `stack/ssl`; run `./generate-certificate.sh` in that folder to create fresh
   self-signed certificates when needed.
3. Run `pwsh ./start-services.ps1 -EnvFile pgsql/.env.5.2.0` (or your variant).
   Include `-Rebuild` whenever you change OneRoster source.
4. Optionally seed bootstrap data:
   - Run with `-InitializeAdminClients` to create the test LEA/School API
     clients and ODS instance record. PostgreSQL uses `settings/bootstrap.sh`;
     MSSQL uses `settings/bootstrap-mssql.sh`.
   - Run with `-InitializeOneRosterViews` to apply the OneRoster SQL bootstrap
     artifacts against the ODS database. Choose the artifact engine with
     `-DbType Postgres` or `-DbType Mssql`. Requires `CONNECTION_CONFIG` and
     `ONEROSTER_ARTIFACT_VERSION` to be set in the env file (or
     `CONNECTION_CONFIG` as an environment variable).
5. InstallType:
   - `InstallType` can be `SingleTenant` or `MultiTenant`. The default is `SingleTenant`.
   - When `InstallType` is `MultiTenant`, `start-services.ps1` uses the multi-tenant env file, starts the multi-tenant compose stack.
6. Access the stack:
   - Ed-Fi API: `https://localhost/<ODS_API_VIRTUAL_NAME>`
   - OneRoster API: `https://localhost/<ONEROSTER_API_VIRTUAL_NAME>`
   - Swagger UI: `https://localhost/<DOCS_VIRTUAL_NAME>`
   - PGAdmin: `http://localhost:5050`
7. Stop the stack with `pwsh ./stop-services.ps1 [-Purge] -EnvFile pgsql/.env.5.2.0`.
