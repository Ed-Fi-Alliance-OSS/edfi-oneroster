#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Licensed to 1EdTech Consortium, Inc. under one or more agreements.
# 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
# See the LICENSE and NOTICES files in the project root for more information.
"""Create the school 255901001 OneRoster client that the assessment rostering Bruno suite uses.

The stack's School client is ed-org 255901107, which has no assessment registrations in the Grand
Bend sample, so tests/bruno/tests-assessment needs a client for school 255901001.

Creates the application "Assessment Test Application" (vendor "Test Vendor", claim set "Ed-Fi
Sandbox") with the API client "School 255901001 Test Api Client" in the PostgreSQL stack's
EdFi_Admin. A separate application, because stack/settings/bootstrap.sh resets every ed-org link on
"Test Application" when rerun. Run start-services.ps1 -InitializeAdminClients first. The SQL Server
stack isn't covered.

Credentials go to tests/bruno/.env.assessment-clients (mode 600, git-ignored) as
ODS_SCHOOL001_KEY/SECRET, single-quoted so the file can be sourced. Nothing secret is printed.
Idempotent: an existing client whose credentials are in the file is kept.

Remove: delete the API client, its links and the application from EdFi_Admin.
"""
import os
import secrets
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
CREDS_FILE = os.path.join(HERE, ".env.assessment-clients")
SCHOOL_ID = 255901001

ODS_APP = "Assessment Test Application"
ODS_CLIENT = "School 255901001 Test Api Client"


def read_env(path):
    values = {}
    with open(path) as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def write_creds(creds):
    fd = os.open(CREDS_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as handle:
        handle.write("# School 255901001 OneRoster client (create-assessment-clients.py). Don't commit.\n")
        for key in sorted(creds):
            # Single-quoted so the file can be sourced: a secret can contain shell characters
            value = creds[key].replace("'", "'\\''")
            handle.write(f"{key}='{value}'\n")
    os.chmod(CREDS_FILE, 0o600)


def psql_admin(sql):
    # SQL goes in on stdin, so the secret never appears in a process argument list
    result = subprocess.run(
        ["docker", "exec", "-i", "db-admin", "psql", "-U", "postgres", "-d", "EdFi_Admin", "-v", "ON_ERROR_STOP=1", "-Atq"],
        input=sql, capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit(f"EdFi_Admin query failed: {result.stderr.strip()}")
    return result.stdout.strip()


def ods_client(creds):
    existing = psql_admin(f"select ApiClientId from dbo.ApiClients where Name = '{ODS_CLIENT}';")
    if existing and creds.get("ODS_SCHOOL001_KEY") and creds.get("ODS_SCHOOL001_SECRET"):
        print(f"ODS: kept {ODS_CLIENT}")
        return
    if existing:
        sys.exit(f"ODS: {ODS_CLIENT} exists but its credentials aren't in {CREDS_FILE}. Remove it first.")

    # A fresh EdFi_Admin (another data standard, a restored volume) gets the credentials already in
    # the file, so every ODS stack accepts the same client
    key = creds.get("ODS_SCHOOL001_KEY") or secrets.token_hex(10)
    secret = creds.get("ODS_SCHOOL001_SECRET") or secrets.token_urlsafe(24)
    psql_admin(f"""
DO $$
DECLARE
  vendor_id int := (select VendorId from dbo.Vendors where VendorName = 'Test Vendor');
  user_id int;
  ods_instance_id int := (select OdsInstanceId from dbo.OdsInstances where Name = 'Ods Instance' and InstanceType = 'ODS');
  application_id int;
  app_edorg_id int;
  api_client_id int;
BEGIN
  IF vendor_id IS NULL OR ods_instance_id IS NULL THEN
    RAISE EXCEPTION 'Test Vendor or Ods Instance missing: run start-services.ps1 -InitializeAdminClients first';
  END IF;
  SELECT UserId INTO user_id FROM dbo.Users WHERE Vendor_VendorId = vendor_id ORDER BY UserId LIMIT 1;

  SELECT ApplicationId INTO application_id FROM dbo.Applications WHERE ApplicationName = '{ODS_APP}' AND Vendor_VendorId = vendor_id;
  IF application_id IS NULL THEN
    INSERT INTO dbo.Applications (ApplicationName, Vendor_VendorId, ClaimSetName) VALUES ('{ODS_APP}', vendor_id, 'Ed-Fi Sandbox');
    SELECT LASTVAL() INTO application_id;
  END IF;

  INSERT INTO dbo.ApiClients (Key, Secret, Name, IsApproved, UseSandbox, SandboxType, Application_ApplicationId, User_UserId, SecretIsHashed)
  VALUES ('{key}', '{secret}', '{ODS_CLIENT}', TRUE, FALSE, 0, application_id, user_id, FALSE);
  SELECT LASTVAL() INTO api_client_id;

  INSERT INTO dbo.ApiClientOdsInstances (ApiClient_ApiClientId, OdsInstance_OdsInstanceId) VALUES (api_client_id, ods_instance_id);

  INSERT INTO dbo.ApplicationEducationOrganizations (EducationOrganizationId, Application_ApplicationId) VALUES ({SCHOOL_ID}, application_id);
  SELECT LASTVAL() INTO app_edorg_id;
  INSERT INTO dbo.ApiClientApplicationEducationOrganizations (ApplicationEdOrg_ApplicationEdOrgId, ApiClient_ApiClientId) VALUES (app_edorg_id, api_client_id);
END $$;
""")
    creds["ODS_SCHOOL001_KEY"] = key
    creds["ODS_SCHOOL001_SECRET"] = secret
    print(f"ODS: created {ODS_CLIENT} in {ODS_APP} (Ed-Fi Sandbox, ed-org {SCHOOL_ID})")


def main():
    creds = read_env(CREDS_FILE) if os.path.exists(CREDS_FILE) else {}
    ods_client(creds)
    write_creds(creds)
    print(f"Credentials: {CREDS_FILE} (mode 600)")


if __name__ == "__main__":
    main()
