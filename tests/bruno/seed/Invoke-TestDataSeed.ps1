# SPDX-License-Identifier: Apache-2.0
# Licensed to 1EdTech Consortium, Inc. under one or more agreements.
# 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
# See the LICENSE and NOTICES files in the project root for more information.

# Adds Bruno-only test data to the ODS of every tenant, after the stack and the OneRoster
# views are up and before Bruno runs. The data lives only here: it is not part of the
# shipped sample data or the deploy scripts.
#
# Each seed script ends by refreshing the OneRoster data, so the API serves the new rows
# right away.
#
# Expects the variables run-bruno-e2e.ps1 sets in the process: CONNECTION_CONFIG for a
# single tenant, TENANTS_CONNECTION_CONFIG for multiple tenants.
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('4.0.0', '5.2.0', '6.1.0')]
    [string]$Version,

    [Parameter(Mandatory = $true)]
    [ValidateSet('SingleTenant', 'MultiTenant')]
    [string]$InstallType,

    [Parameter(Mandatory = $true)]
    [ValidateSet('postgres', 'mssql')]
    [string]$DbType
)

$ErrorActionPreference = 'Stop'

Import-Module (Join-Path $PSScriptRoot '..\..\..\stack\setup-oneroster-data.psm1') -Force

$engineFolder = if ($DbType -eq 'mssql') { 'mssql' } else { 'pgsql' }
$seedDir = Join-Path $PSScriptRoot "$Version\$engineFolder"
$seedFiles = @(Get-ChildItem -Path $seedDir -Filter '*.sql' | Sort-Object Name)
if ($seedFiles.Count -eq 0) {
    throw "No seed scripts found in $seedDir"
}

# The db-admin container of each tenant, with the admin connection that leads to its ODS.
$targets = @()
if ($InstallType -eq 'MultiTenant') {
    if ([string]::IsNullOrWhiteSpace($env:TENANTS_CONNECTION_CONFIG)) {
        throw 'TENANTS_CONNECTION_CONFIG must be set to seed a multi-tenant stack.'
    }
    $tenants = ConvertFrom-Json $env:TENANTS_CONNECTION_CONFIG -AsHashtable
    foreach ($tenant in @('Tenant1', 'Tenant2')) {
        $targets += @{
            Name             = $tenant
            ContainerId      = "db-admin-$($tenant.ToLower())"
            ConnectionConfig = $tenants[$tenant]['adminConnection']
        }
    }
}
else {
    if ([string]::IsNullOrWhiteSpace($env:CONNECTION_CONFIG)) {
        throw 'CONNECTION_CONFIG must be set to seed a single-tenant stack.'
    }
    $targets += @{
        Name             = 'single tenant'
        ContainerId      = if ($DbType -eq 'mssql') { 'ed-fi-db-admin' } else { 'db-admin' }
        ConnectionConfig = $env:CONNECTION_CONFIG
    }
}

foreach ($target in $targets) {
    Write-Host "Seeding Bruno test data for $($target.Name)..." -ForegroundColor Cyan
    $odsConn = Get-OneRosterOdsConnection `
        -ContainerId $target.ContainerId `
        -ConnectionConfig $target.ConnectionConfig `
        -DbType $DbType
    foreach ($seedFile in $seedFiles) {
        Invoke-OdsSqlFile -ContainerId $target.ContainerId -OdsConn $odsConn -Path $seedFile.FullName -DbType $DbType
    }
}

Write-Host 'Bruno test data seeded.' -ForegroundColor Green
