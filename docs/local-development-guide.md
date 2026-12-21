# Local Development Guide

This guide walks you through setting up Ed-Fi OneRoster for local development
and testing. It assumes you already have a running Ed-Fi ODS/API instance and a
PostgreSQL or MSSQL database server available.

## Prerequisites

- **Node.js** 24 LTS (24.11.0) or later
- **Ed-Fi ODS** already deployed and running (Data Standard 4.0, 5.x, or 6.1)
  - The ODS database must be accessible from your development machine
  - The `EdFi_Admin` database must be reachable (contains ODS instance
    connection strings)
- **PostgreSQL** or **Microsoft SQL Server** matching your ODS deployment
- **Ed-Fi ODS API configured as an OAuth2 provider** — set `Security:AccessTokenType` to `jwt` in the ODS API `appsettings.json`. The issued JWTs must include one or more OneRoster scopes (`roster.readonly`, `roster-core.readonly`, `roster-demographics.readonly`). Copy the value of `Security:Jwt:SigningKey:PublicKey` from `appsettings.json` into `OAUTH2_PUBLIC_KEY_PEM` in your `.env` file.

## Step 1: Configure Environment Variables

Copy the example file and edit it with your local values:

```bash
cp .env.example .env
```

The sections below describe every relevant setting.

>[!NOTE]
> **Connection Strings and Encryption**
>
> For both SQL Server and PostgreSQL, local development often uses self-signed
> or untrusted certificates, which can cause connection errors if encryption is
> enabled by default.
>
> - **SQL Server:** connections are **encrypted with certificate validation by
>   default**. A default installation on localhost presents a self-signed
>   certificate, which validation rejects — so local development needs one of two
>   opt-outs in the connection string:
>
>   - **Recommended — `TrustServerCertificate=True`.** Keeps traffic encrypted and
>     skips only certificate validation.
>   - **Fallback — `Encrypt=False`.** Disables encryption entirely. Use only when
>     the server has no usable TLS certificate.
>
>   Without one of these, the service still starts, then fails with a
>   certificate validation error on the first request that touches that
>   database — connections are opened lazily, not at boot. Neither opt-out is
>   advised for production; the application logs a warning whenever either is in
>   effect. To set up a proper certificate, see
>   [Install a valid certificate on the
>   server](https://learn.microsoft.com/en-us/sql/database-engine/configure-windows/enable-encrypted-connections-to-the-database-engine).
>
>   **Internal or enterprise CA.** Validation uses Node's bundled root
>   certificate store, which does not include private CAs — so a correctly
>   configured server fronted by an internal CA fails with
>   `unable to verify the first certificate`. Supply the CA rather than disabling
>   validation:
>
>   - `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` for the service. The file may be a
>     bundle containing several CAs. This is deliberately not a connection-string
>     parameter: MSSQL connection strings are shared with the ODS API and Admin
>     API, and their .NET parsers reject any keyword they do not recognise.
>   - `DB_SSL_CA=/path/to/ca.pem` for the `standard/deploy-mssql.js` and
>     `standard/refresh-data-mssql.js` tooling, which is configured by
>     environment variables rather than a connection string.
>
> - **PostgreSQL:** For local development, you can either disable SSL
>   (sslmode=disable) for simplicity, or enable it with sslmode=require and
>   allow self-signed certificates (for example, by setting
>   rejectUnauthorized=false). For production, always use trusted certificates
>   with a strict mode such as verify-full and proper CA validation.
>
> For more information on connection string formats and encryption options, see:
>
> - [Connection string syntax (MSSQL)](https://learn.microsoft.com/en-us/sql/connect/ado-net/connection-string-syntax)
> - [Connection string parameters (PostgreSQL)](https://www.npgsql.org/doc/connection-string-parameters.html)

---

### Core API Settings

```bash
# Port the OneRoster API listens on
PORT=3000

# Optional base path when hosted behind a virtual directory (e.g., IIS)
# Leave empty for local development
API_BASE_PATH=

# Database type: 'postgres' or 'mssql'
DB_TYPE=postgres

# Node environment. No application behavior depends on this; Express treats
# any value other than 'production' as development.
NODE_ENV=dev

# Logger verbosity: fatal | error | warn | info | debug | trace | silent
LOG_LEVEL=info

# Correlation IDs, enabled by default, as in the Ed-Fi ODS API. Each request gets the ID
# sent in the CORRELATION_ID_HEADER_NAME header or, only when that header is absent, in the
# correlationId query parameter (printable ASCII, up to 64 characters, surrounding spaces
# dropped); otherwise a generated UUID. Every log entry written while handling the request
# includes it as "correlationId", and the response returns it in the same header (also
# exposed to browsers through CORS).
# CORRELATION_ID_ENABLED and CORRELATION_ID_RESPONSE_HEADER accept only "true" or "false"
# (case-insensitive); any other value, or an invalid header name, aborts startup.
# CORRELATION_ID_ENABLED=true
# CORRELATION_ID_HEADER_NAME=correlation-id
# CORRELATION_ID_RESPONSE_HEADER=true
```

### Optional HTTPS/TLS (Local Testing)

Use this only when the Node API is exposed directly from your machine. If you
run through the stack NGINX reverse proxy, keep HTTPS disabled in the Node API
and let NGINX terminate TLS.

```bash
ENABLE_HTTPS=false
TLS_KEY_PATH=
TLS_CERT_PATH=
TLS_CA_PATH=
```

To test direct HTTPS locally:

1. Create a certs folder in the repo root.
2. Create a self-signed key and certificate.

**Linux / macOS / Git Bash:**

```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout certs/tls.key \
  -out certs/tls.crt \
  -days 365 \
  -subj "/CN=localhost"
```

**Windows (PowerShell) — OpenSSL not found:**

OpenSSL is not in the Windows PATH by default. Use one of these alternatives:

Option A — OpenSSL bundled with Git for Windows (no install needed):

```powershell
New-Item -ItemType Directory -Force -Path certs
& "C:\Program Files\Git\usr\bin\openssl.exe" req -x509 -newkey rsa:2048 -nodes `
  -keyout certs/tls.key `
  -out certs/tls.crt `
  -days 365 `
  -subj "/CN=localhost"
```

Option B — WSL (if installed):

```powershell
wsl openssl req -x509 -newkey rsa:2048 -nodes `
  -keyout certs/tls.key `
  -out certs/tls.crt `
  -days 365 `
  -subj "/CN=localhost"
```

Option C — PowerShell built-in (no OpenSSL at all):

```powershell
New-Item -ItemType Directory -Force -Path certs
$cert = New-SelfSignedCertificate -DnsName "localhost" `
  -CertStoreLocation "cert:\CurrentUser\My" `
  -NotAfter (Get-Date).AddDays(365)
$pwd = ConvertTo-SecureString -String "temppass" -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath certs/tls.pfx -Password $pwd
# Convert PFX to PEM (requires Git OpenSSL)
& "C:\Program Files\Git\usr\bin\openssl.exe" pkcs12 -in certs/tls.pfx -nocerts -nodes -out certs/tls.key -passin pass:temppass
& "C:\Program Files\Git\usr\bin\openssl.exe" pkcs12 -in certs/tls.pfx -nokeys -out certs/tls.crt -passin pass:temppass
```

1. Set these values in `.env`:

```bash
ENABLE_HTTPS=true
TLS_KEY_PATH=./certs/tls.key
TLS_CERT_PATH=./certs/tls.crt
# Optional CA chain
TLS_CA_PATH=
```

1. Start the API and test:

```bash
node server.js
curl -k https://localhost:3000/health-check
```

References for creating local certificates:

- OpenSSL req manual:
  [https://www.openssl.org/docs/manmaster/man1/openssl-req.html](https://www.openssl.org/docs/manmaster/man1/openssl-req.html)
- mkcert for trusted local development certs:
  [https://github.com/FiloSottile/mkcert](https://github.com/FiloSottile/mkcert)

### Single-Tenant Mode (Default)

Use this when your ODS has a single `EdFi_Admin` database (the most common local setup).

```bash
MULTITENANCY_ENABLED=false

# PostgreSQL — replace host, port, database, username, and password as needed
CONNECTION_CONFIG={"adminConnection":"host=localhost;port=5432;database=EdFi_Admin;username=postgres;password=<your_db_password>"}

# MSSQL equivalent:
# CONNECTION_CONFIG={"adminConnection":"server=localhost;database=EdFi_Admin;user id=sa;password=<your_db_password>;TrustServerCertificate=true"}

# Encryption key used to decrypt ODS connection strings stored in EdFi_Admin
# Generate a new key with: openssl rand -base64 32
# Value must match the ODS API ApiSettings:OdsConnectionStringEncryptionKey configuration value.
ODS_CONNECTION_STRING_ENCRYPTION_KEY=<your-base64-key>
```

#### External ODS Instances (Optional)

By default, ODS connection strings are read from the `EdFi_Admin.OdsInstances`
table. Use `ODS_INSTANCES` if you prefer to keep connection strings out of the
database, such as when injecting them via a secret store or container
environment variables during deployment.

```bash
# Without context routing:
ODS_INSTANCES={"3":{"ConnectionString":"Server=localhost;Database=EdFi_Ods_2026;user id=sa;password=<pwd>;TrustServerCertificate=true"}}

# With context routing (schoolYearFromRoute):
ODS_INSTANCES={"3":{"ConnectionString":"Server=localhost;Database=EdFi_Ods_2026;user id=sa;password=<pwd>;TrustServerCertificate=true","ContextValueByKey":{"schoolYearFromRoute":"2026"}},"4":{"ConnectionString":"Server=localhost;Database=EdFi_Ods_2027;user id=sa;password=<pwd>;TrustServerCertificate=true","ContextValueByKey":{"schoolYearFromRoute":"2027"}}}
```

If a requested ODS instance is not found in `ODS_INSTANCES`, the system falls back to querying `EdFi_Admin.OdsInstances`. Leave `ODS_INSTANCES` empty to always use the database.

### Multi-Tenant Mode

Use this when each tenant has its own `EdFi_Admin` database.

```bash
MULTITENANCY_ENABLED=true

# PostgreSQL — add as many tenants as needed
TENANTS_CONNECTION_CONFIG={"Tenant1":{"adminConnection":"host=localhost;port=5432;database=EdFi_Admin_Tenant1;username=postgres;password=<tenant1_db_password>"},"Tenant2":{"adminConnection":"host=localhost;port=5432;database=EdFi_Admin_Tenant2;username=postgres;password=<tenant2_db_password>"}}

# MSSQL equivalent:
# TENANTS_CONNECTION_CONFIG={"Tenant1":{"adminConnection":"server=localhost;database=EdFi_Admin_Tenant1;user id=sa;password=<tenant1_db_password>;TrustServerCertificate=true"},"Tenant2":{"adminConnection":"server=localhost;database=EdFi_Admin_Tenant2;user id=sa;password=<tenant2_db_password>;TrustServerCertificate=true"}}

# Encryption key (same as single-tenant)
ODS_CONNECTION_STRING_ENCRYPTION_KEY=<your-base64-key>
```

#### External ODS Instances per Tenant (Optional)

Each tenant can optionally include an `OdsInstances` map directly in `TENANTS_CONNECTION_CONFIG`. When present, ODS connections for that tenant are resolved from the config instead of querying its `EdFi_Admin` database.

```bash
# PostgreSQL — tenants with inline ODS instances (ContextValueByKey is optional):
TENANTS_CONNECTION_CONFIG={"Tenant1":{"adminConnection":"host=localhost;port=5432;database=EdFi_Admin_Tenant1;username=postgres;password=<pwd>","OdsInstances":{"3":{"ConnectionString":"host=localhost;port=5432;database=EdFi_Ods_2026;username=postgres;password=<pwd>","ContextValueByKey":{"schoolYearFromRoute":"2026"}},"4":{"ConnectionString":"host=localhost;port=5432;database=EdFi_Ods_2027;username=postgres;password=<pwd>","ContextValueByKey":{"schoolYearFromRoute":"2027"}}}},"Tenant2":{"adminConnection":"host=localhost;port=5432;database=EdFi_Admin_Tenant2;username=postgres;password=<pwd>"}}

# MSSQL equivalent:
# TENANTS_CONNECTION_CONFIG={"Tenant1":{"adminConnection":"server=localhost;database=EdFi_Admin_Tenant1;user id=sa;password=<pwd>;TrustServerCertificate=true","OdsInstances":{"3":{"ConnectionString":"server=localhost;database=EdFi_Ods_2026;user id=sa;password=<pwd>;TrustServerCertificate=true","ContextValueByKey":{"schoolYearFromRoute":"2026"}},"4":{"ConnectionString":"server=localhost;database=EdFi_Ods_2027;user id=sa;password=<pwd>;TrustServerCertificate=true","ContextValueByKey":{"schoolYearFromRoute":"2027"}}}},"Tenant2":{"adminConnection":"server=localhost;database=EdFi_Admin_Tenant2;user id=sa;password=<pwd>;TrustServerCertificate=true"}}
```

Tenants without `OdsInstances` continue to resolve ODS connections from their own `EdFi_Admin` database. You can mix tenants — some with inline instances, some without.

### ODS Context Routing (Optional)

Enable when you need to route requests to different ODS instances based on a URL
segment (e.g., school year).

```bash
# Example: route by school year extracted from the URL path
ODS_CONTEXT_ROUTE_TEMPLATE={schoolYearFromRoute:range(2026,2027)}

# Leave empty (or omit) to disable context routing
# ODS_CONTEXT_ROUTE_TEMPLATE=
```

### PostgreSQL-Specific Settings

Required when `DB_TYPE=postgres`.

```bash

# pg-boss backing-store connection — used for scheduling materialized-view refresh jobs.
# Explicit PostgreSQL admin connection used for pg-boss metadata storage.
# Valid options:
# - Tenant admin DB (multi-tenant mode)
# - Same admin DB referenced by CONNECTION_CONFIG (single-tenant mode)
# - Dedicated pg-boss database
PG_BOSS_CONNECTION_CONFIG={"adminConnection":"host=localhost;port=5432;database=EdFi_Admin;username=postgres;password=<your_db_password>"}

# Cron schedule for materialized view refresh (every 15 minutes by default)
PGBOSS_CRON=*/15 * * * *
```

### OAuth2 & JWT Configuration

```bash
OAUTH2_ISSUERBASEURL=https://localhost/api
OAUTH2_AUDIENCE=https://localhost/oneroster-api
OAUTH2_TOKENSIGNINGALG=RS256

# PEM-encoded RSA public key for verifying tokens (use \n for line breaks)
# Value must match the Security:Jwt:SigningKey:PublicKey configuration value in the ODS API appsettings.json.
OAUTH2_PUBLIC_KEY_PEM=-----BEGIN PUBLIC KEY-----\nMIIBIjANBgk...\n-----END PUBLIC KEY-----
```

### Security & Performance

```bash
# Comma-separated list of allowed CORS origins
CORS_ORIGINS=http://localhost:3000,https://localhost

# Rate limiting
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX_REQUESTS=100

# Set to true when running behind a reverse proxy (IIS, NGINX, ARR)
TRUST_PROXY=false

# API documentation endpoints, both served by default. Each accepts only "true" or "false"
# (case-insensitive); any other value aborts startup.
# ENABLE_SWAGGER_UI governs the interactive console at /docs (and its static assets);
# ENABLE_OPEN_API_METADATA governs the OpenAPI document at /swagger.json. Each also controls
# whether the matching URL (swaggerUI, openApiMetadata) is advertised by the discovery
# endpoint.
# The console loads its spec from /swagger.json, so when ENABLE_SWAGGER_UI is unset it follows
# ENABLE_OPEN_API_METADATA: setting ENABLE_OPEN_API_METADATA=false alone turns both off.
# Setting ENABLE_SWAGGER_UI=true while the document is disabled is rejected at startup, so
# leave the UI line commented out unless you specifically want to disable the console on its
# own with ENABLE_SWAGGER_UI=false.
# ENABLE_SWAGGER_UI=true
ENABLE_OPEN_API_METADATA=true
```

---

## Step 2: Deploy the OneRoster Database Schema

The OneRoster API reads from views or tables that must be deployed on top of
your existing ODS database. Run the appropriate script for your database type
and Ed-Fi Data Standard version.

> **Note:** These scripts use a separate `.env.deploy` file so that deployment credentials can differ from runtime credentials.

### PostgreSQL

#### Configure deployment credentials

```bash
cd standard
cp .env.deploy.example .env.deploy
```

Edit `.env.deploy`:

```bash
DB_HOST=localhost
DB_PORT=5432
DB_NAME=EdFi_Ods        # target ODS database
DB_USER=postgres
DB_PASS=<your_db_password>
DB_SSL=false
PG_STATEMENT_TIMEOUT=120000
```

#### Deploy for Data Standard 5.x (5.0, 5.1, 5.2) — recommended

```bash
node deploy-pgsql.js ds5
```

This installs the views and materialized views from `standard/5.2.0/artifacts/` into your ODS database.

#### Deploy for Data Standard 6.1

```bash
node deploy-pgsql.js ds6
```

This installs the artifacts from `standard/6.1.0/artifacts/`. Use this when your ODS is on Data Standard 6.1.

#### Deploy for Data Standard 4.0

```bash
node deploy-pgsql.js ds4
```

This installs the artifacts from `standard/4.0.0/artifacts/`. Use this only when your ODS is on Data Standard 4.0.

> The deployment scripts automatically select the correct artifact directory based on the `ds4`/`ds5`/`ds6` argument.

### Microsoft SQL Server

#### Configure deployment credentials

```bash
cd standard
cp .env.deploy.example .env.deploy
```

Edit `.env.deploy`:

```bash
DB_HOST=localhost
DB_PORT=1433
DB_NAME=EdFi_Ods        # target ODS database
DB_USER=sa
DB_PASS=<your_db_password>
DB_TRUST_SERVER_CERTIFICATE=true
```

#### Deploy for Data Standard 5.x (5.0, 5.1, 5.2) — recommended

```bash
node deploy-mssql.js ds5
```

#### Deploy for Data Standard 6.1

```bash
node deploy-mssql.js ds6
```

#### Deploy for Data Standard 4.0

```bash
node deploy-mssql.js ds4
```

> If you have previously deployed and want to re-run, the scripts are idempotent — existing objects are dropped and recreated.

---

## Step 3: Run the Application

Install dependencies (first time only):

```bash
npm install
```

Start the server:

```bash
node server.js

# Or via npm
npm start
```

The API will be available at `http://localhost:<PORT>` (default: `http://localhost:3000`).

---

## Step 4: Test and Validate

### Quick Endpoint Test

Obtain a JWT from your OAuth2 provider that includes one or more of the required scopes:

- `roster.readonly`
- `roster-core.readonly`
- `roster-demographics.readonly`

Then call any endpoint:

```bash
# Basic connectivity check
curl -i http://localhost:3000/ims/oneroster/rostering/v1p2/orgs \
  -H "Authorization: Bearer <your-token>"

# With pagination and filtering
curl -i "http://localhost:3000/ims/oneroster/rostering/v1p2/users?limit=10&offset=0&sort=familyName&orderBy=asc" \
  -H "Authorization: Bearer <your-token>"
```

### Cross-Database Compatibility Testing

When running both PostgreSQL and MSSQL deployments, validate that both return identical results:

```bash
# Compare API responses from PostgreSQL and MSSQL instances
node tests/compare-api.js

# Compare database query results directly (no HTTP layer)
node tests/compare-database.js

# Run with authentication
node tests/compare-api.js --auth
```
