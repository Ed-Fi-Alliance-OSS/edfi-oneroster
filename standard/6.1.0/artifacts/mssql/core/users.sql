-- SPDX-License-Identifier: Apache-2.0
-- Licensed to 1EdTech Consortium, Inc. under one or more agreements.
-- 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
-- See the LICENSE and NOTICES files in the project root for more information.

-- =============================================
-- MS SQL Server Setup for Users
-- Creates table, indexes, and refresh procedure
-- =============================================

-- Set required options for Ed-Fi database operations
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- =============================================
-- Drop and Create Users Table
-- =============================================
IF OBJECT_ID('oneroster12.users', 'U') IS NOT NULL
    DROP TABLE oneroster12.users;
GO

CREATE TABLE oneroster12.users (
    -- PostgreSQL column order for consistency
    sourcedId NVARCHAR(64) NOT NULL,
    status NVARCHAR(16) NOT NULL,
    dateLastModified DATETIME2 NULL,
    userMasterIdentifier NVARCHAR(256) NULL,
    username NVARCHAR(256) NULL,
    userIds NVARCHAR(MAX) NULL, -- JSON array
    enabledUser NVARCHAR(8) NOT NULL DEFAULT 'true',
    givenName NVARCHAR(256) NULL,
    familyName NVARCHAR(256) NULL,
    middleName NVARCHAR(256) NULL,
    preferredFirstName NVARCHAR(256) NULL,
    preferredMiddleName NVARCHAR(256) NULL,
    preferredLastName NVARCHAR(256) NULL,
    pronouns NVARCHAR(64) NULL,
    role NVARCHAR(32) NULL,
    roles NVARCHAR(MAX) NULL, -- JSON array
    userProfiles NVARCHAR(MAX) NULL, -- JSON array (for OneRoster compatibility)
    identifier NVARCHAR(256) NULL,
    email NVARCHAR(256) NULL,
    sms NVARCHAR(32) NULL,
    phone NVARCHAR(32) NULL,
    agents NVARCHAR(MAX) NULL, -- JSON array (not populated yet)
    grades NVARCHAR(MAX) NULL, -- JSON array or comma-separated
    password NVARCHAR(256) NULL,
    educationOrganizationId BIGINT NULL,
    participantUSI INT NULL,
    metadata NVARCHAR(MAX) NULL -- JSON
);
GO

-- =============================================
-- Create Indexes for Users
-- =============================================
    ALTER TABLE oneroster12.users ADD CONSTRAINT PK_users PRIMARY KEY (sourcedId);
    PRINT '  ✓ Created primary key on users';

-- Create unique constraint on sourcedId
IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'UQ_users_sourcedId')
BEGIN
    ALTER TABLE oneroster12.users ADD CONSTRAINT UQ_users_sourcedId UNIQUE (sourcedId);
    PRINT '  ✓ Created unique constraint on sourcedId';
END;

-- Primary access patterns: by sourcedId, by role, by identifier, by username, by orgs
IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_role_status')
BEGIN
    CREATE INDEX IX_users_role_status ON oneroster12.users (role, status) INCLUDE (givenName, familyName, username);
    PRINT '  ✓ Created IX_users_role_status on users';
END;

IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_identifier')
BEGIN
    CREATE INDEX IX_users_identifier ON oneroster12.users (identifier) WHERE identifier IS NOT NULL;
    PRINT '  ✓ Created IX_users_identifier on users';
END;

IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_username')
BEGIN
    CREATE INDEX IX_users_username ON oneroster12.users (username) WHERE username IS NOT NULL;
    PRINT '  ✓ Created IX_users_username on users';
END;

IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_email')
BEGIN
    CREATE INDEX IX_users_email ON oneroster12.users (email) WHERE email IS NOT NULL;
    PRINT '  ✓ Created IX_users_email on users';
END;

-- Date-based filtering for incremental sync
IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_lastmodified')
BEGIN
    CREATE INDEX IX_users_lastmodified ON oneroster12.users (dateLastModified) WHERE dateLastModified IS NOT NULL;
    PRINT '  ✓ Created IX_users_lastmodified on users';
END;

-- Authorization filters: education organization lookups
IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_educationOrganizationId')
BEGIN
    CREATE INDEX IX_users_educationOrganizationId ON oneroster12.users (educationOrganizationId) WHERE educationOrganizationId IS NOT NULL;
    PRINT '  ✓ Created IX_users_educationOrganizationId on users';
END;

-- Authorization filters: participant lookups
IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_participantUSI')
BEGIN
    CREATE INDEX IX_users_participantUSI ON oneroster12.users (participantUSI);
    PRINT '  ✓ Created IX_users_participantUSI on users';
END;
GO

-- Corrected Users procedure with proper table structure
CREATE OR ALTER PROCEDURE oneroster12.sp_refresh_users
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @StartTime DATETIME2 = GETDATE();
    DECLARE @RowCount INT;
    DECLARE @ErrorMessage NVARCHAR(4000);
    DECLARE @ErrorSeverity INT;
    DECLARE @ErrorState INT;

    -- Log start of refresh
    INSERT INTO oneroster12.refresh_history (table_name, refresh_start, status)
    VALUES ('users', @StartTime, 'Running');

    DECLARE @HistoryID INT = SCOPE_IDENTITY();

    BEGIN TRY
        -- Create staging table matching actual users table structure
        IF OBJECT_ID('tempdb..#staging_users') IS NOT NULL
            DROP TABLE #staging_users;

        CREATE TABLE #staging_users (
            -- PostgreSQL column order for consistency.
            -- HEAP load: a clustered PK on the random MD5 sourcedId would sort these
            -- wide rows on every insert. Uniqueness is enforced by a nonclustered index IX_staging_users_sourcedId
            -- built once after load (see below).
            sourcedId NVARCHAR(64) NOT NULL,
            status NVARCHAR(16) NOT NULL,
            dateLastModified DATETIME2 NULL,
            userMasterIdentifier NVARCHAR(256) NULL,
            username NVARCHAR(256) NULL,
            userIds NVARCHAR(MAX) NULL,
            enabledUser NVARCHAR(8) NOT NULL DEFAULT 'true',
            givenName NVARCHAR(256) NULL,
            familyName NVARCHAR(256) NULL,
            middleName NVARCHAR(256) NULL,
            preferredFirstName NVARCHAR(256) NULL,
            preferredMiddleName NVARCHAR(256) NULL,
            preferredLastName NVARCHAR(256) NULL,
            pronouns NVARCHAR(64) NULL,
            role NVARCHAR(32) NULL,
            roles NVARCHAR(MAX) NULL,
            userProfiles NVARCHAR(MAX) NULL,
            identifier NVARCHAR(256) NULL,
            email NVARCHAR(256) NULL,
            sms NVARCHAR(32) NULL,
            phone NVARCHAR(32) NULL,
            agents NVARCHAR(MAX) NULL,
            grades NVARCHAR(MAX) NULL,
            password NVARCHAR(256) NULL,
            educationOrganizationId BIGINT NULL,
            participantUSI INT NULL,
            metadata NVARCHAR(MAX) NULL
        );

        -- Materialize intermediates into indexed #temp tables, then do three simple
        -- inserts. SQL Server does not materialize CTEs, so the previous single
        -- WITH ... UNION ALL ... INSERT re-expanded the staff classification chain per
        -- staff row, producing a huge cardinality estimate and a tempdb-spilling
        -- sort. Materializing each step gives the optimizer real row counts; the
        -- emitted output is unchanged apart from the roles dedup noted below.

        -- ---- Students -------------------------------------------------------

        -- Latest grade level per student (by entry date)
        SELECT x.StudentUSI, x.grade_level
        INTO #student_grade
        FROM (
            SELECT
                ssa.StudentUSI,
                gld.CodeValue as grade_level,
                ROW_NUMBER() OVER (
                    -- partition by student alone (not student, schoolyear) so a
                    -- student with enrolments in multiple years yields one user row
                    PARTITION BY ssa.StudentUSI
                    ORDER BY
                        ssa.EntryDate DESC,
                        -- NULLS FIRST on ExitWithdrawDate, matching the PgSQL artifact:
                        -- a still-open enrollment outranks a withdrawn one with the same
                        -- EntryDate. SQL Server sorts NULL as the lowest value, so a bare
                        -- DESC would put open enrollments last and pick a different grade
                        -- level than PostgreSQL, whose DESC defaults to NULLS FIRST.
                        CASE WHEN ssa.ExitWithdrawDate IS NULL THEN 0 ELSE 1 END,
                        ssa.ExitWithdrawDate DESC,
                        gld.CodeValue DESC
                ) as seq
            FROM edfi.StudentSchoolAssociation ssa
                JOIN edfi.Descriptor gld
                    ON ssa.EntryGradeLevelDescriptorId = gld.DescriptorId
        ) x
        WHERE x.seq = 1;
        CREATE CLUSTERED INDEX IX_tmp_student_grade ON #student_grade (StudentUSI);

        -- Student identification codes (JSON array per student/edorg).
        -- DS 6.1: StudentEducationOrganizationAssociationStudentIdentificationCode was
        -- promoted to edfi.StudentIdentificationCode. Its PK narrowed to
        -- (EducationOrganizationId, StudentIdentificationSystemDescriptorId, StudentUSI) --
        -- AssigningOrganizationIdentificationCode is no longer part of the key -- so a
        -- student now contributes at most one entry per identification system per org.
        SELECT
            sid.StudentUSI,
            sid.EducationOrganizationId,
            (SELECT
                d2.CodeValue AS type,
                sid2.IdentificationCode AS identifier
             FROM edfi.StudentIdentificationCode sid2
                JOIN edfi.Descriptor d2 ON sid2.StudentIdentificationSystemDescriptorId = d2.DescriptorId
                -- Only identification systems mapped to TRUE (see 02_descriptorMappings.sql).
                JOIN edfi.descriptormapping mappedstudentidsystem
                    ON mappedstudentidsystem.value = d2.CodeValue
                    AND mappedstudentidsystem.namespace = d2.Namespace
                    AND mappedstudentidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor'
                    AND mappedstudentidsystem.mappedvalue = 'TRUE'
                    -- FALSE takes precedence: a value mapped to both is hidden.
                    AND NOT EXISTS (SELECT 1 FROM edfi.descriptormapping hiddenstudentidsystem
                                    WHERE hiddenstudentidsystem.value = d2.CodeValue
                                      AND hiddenstudentidsystem.namespace = d2.Namespace
                                      AND hiddenstudentidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor'
                                      AND hiddenstudentidsystem.mappedvalue = 'FALSE')
             WHERE sid2.StudentUSI = sid.StudentUSI
               AND sid2.EducationOrganizationId = sid.EducationOrganizationId
             ORDER BY d2.CodeValue
             FOR JSON PATH) AS ids
        INTO #student_ids
        FROM edfi.StudentIdentificationCode sid
        GROUP BY sid.StudentUSI, sid.EducationOrganizationId;
        CREATE CLUSTERED INDEX IX_tmp_student_ids ON #student_ids (StudentUSI, EducationOrganizationId);

        -- Student org associations (one row per enrollment) with school-scoped sourcedId
        SELECT
            ssa.StudentUSI,
            s.LocalEducationAgencyId,
            s.SchoolId,
            LOWER(CONVERT(VARCHAR(32), HASHBYTES('MD5', CAST(s.SchoolId AS VARCHAR(MAX)) COLLATE Latin1_General_BIN), 2)) as sourcedid,
            ssa.PrimarySchool,
            ssa.EntryDate
        INTO #student_orgs
        FROM edfi.StudentSchoolAssociation ssa
            JOIN edfi.School s ON ssa.SchoolId = s.SchoolId;
        CREATE CLUSTERED INDEX IX_tmp_student_orgs ON #student_orgs (StudentUSI, SchoolId);

        -- Distinct (student, school) with a per-school "primary enrollment" flag, so a
        -- re-enrollment at the same school does not duplicate the org in roles.
        SELECT
            StudentUSI,
            SchoolId,
            sourcedid,
            MAX(CAST(PrimarySchool AS INT)) AS primary_flag
        INTO #student_orgs_distinct
        FROM #student_orgs
        GROUP BY StudentUSI, SchoolId, sourcedid;
        CREATE CLUSTERED INDEX IX_tmp_student_orgs_distinct ON #student_orgs_distinct (StudentUSI);

        -- Most-recently-entered school per student, preserving the original
        -- "primary = flagged primary OR most-recent enrollment" semantics.
        SELECT StudentUSI, SchoolId
        INTO #student_recent_org
        FROM (
            SELECT
                StudentUSI,
                SchoolId,
                ROW_NUMBER() OVER (
                    PARTITION BY StudentUSI
                    ORDER BY EntryDate DESC
                ) AS seq
            FROM #student_orgs
        ) ranked
        WHERE seq = 1;
        CREATE CLUSTERED INDEX IX_tmp_student_recent_org ON #student_recent_org (StudentUSI);

        -- roles JSON per student (set-based STRING_AGG over the deduped orgs)
        SELECT
            sod.StudentUSI,
            '[' + STRING_AGG(
                CAST(
                    '{"roleType":"' +
                    CASE WHEN sod.primary_flag = 1 OR sod.SchoolId = sro.SchoolId
                         THEN 'primary' ELSE 'secondary' END +
                    '","role":"student","org":{"href":"/orgs/' + sod.sourcedid +
                    '","sourcedId":"' + sod.sourcedid + '","type":"org"}}'
                AS NVARCHAR(MAX)),
                ','
            ) WITHIN GROUP (ORDER BY sod.SchoolId) + ']' AS roles
        INTO #student_orgs_agg
        FROM #student_orgs_distinct sod
            LEFT JOIN #student_recent_org sro ON sod.StudentUSI = sro.StudentUSI
        GROUP BY sod.StudentUSI;
        CREATE CLUSTERED INDEX IX_tmp_student_orgs_agg ON #student_orgs_agg (StudentUSI);

        -- Distinct (student, school): one user row per school (re-enrollments collapse)
        SELECT DISTINCT StudentUSI, SchoolId
        INTO #student_school
        FROM #student_orgs;
        CREATE CLUSTERED INDEX IX_tmp_student_school ON #student_school (StudentUSI, SchoolId);

        -- Preferred student email (Home/Personal first).
        -- DS 6.1: StudentEducationOrganizationAssociationElectronicMail was renamed to
        -- edfi.StudentDirectoryElectronicMail; the key is unchanged.
        SELECT StudentUSI, ElectronicMailAddress
        INTO #student_email
        FROM (
            SELECT DISTINCT
                seo.StudentUSI,
                seo.ElectronicMailAddress,
                ROW_NUMBER() OVER (
                    PARTITION BY seo.StudentUSI
                    ORDER BY
                        CASE WHEN d.CodeValue = 'Home/Personal' THEN 1 ELSE 2 END,
                        d.CodeValue
                ) as email_rank
            FROM edfi.StudentDirectoryElectronicMail seo
                JOIN edfi.Descriptor d
                    ON seo.ElectronicMailTypeDescriptorId = d.DescriptorId
            WHERE seo.ElectronicMailAddress IS NOT NULL
              -- exclude do-not-publish addresses before ranking, so a suppressed preferred
              -- address falls through to the next publishable one
              AND (seo.DoNotPublishIndicator IS NULL OR seo.DoNotPublishIndicator = 0)
        ) x
        WHERE x.email_rank = 1;
        CREATE CLUSTERED INDEX IX_tmp_student_email ON #student_email (StudentUSI);

        -- ---- Staff ----------------------------------------------------------

        -- Preferred staff email (Work first), resolved per (staff, education organization).
        -- DS 6.1: StaffElectronicMail and StaffEducationOrganizationContactAssociation were
        -- both replaced by edfi.StaffDirectoryElectronicMail, which adds
        -- EducationOrganizationId to the key so contact details can vary by organization.
        -- Staff user rows are emitted per (staff, school), so the preference is resolved
        -- per organization and joined on the school below -- picking one address per person
        -- would stamp one school's address onto every school row for that staff member.
        WITH ranked_staff_email AS (
            SELECT
                seo.StaffUSI,
                seo.EducationOrganizationId,
                seo.ElectronicMailAddress,
                ROW_NUMBER() OVER (
                    PARTITION BY seo.StaffUSI, seo.EducationOrganizationId
                    ORDER BY
                        CASE WHEN d.CodeValue = 'Work' THEN 1 ELSE 2 END,
                        d.CodeValue,
                        seo.ElectronicMailAddress
                ) as org_rank,
                ROW_NUMBER() OVER (
                    PARTITION BY seo.StaffUSI
                    ORDER BY
                        CASE WHEN d.CodeValue = 'Work' THEN 1 ELSE 2 END,
                        d.CodeValue,
                        seo.ElectronicMailAddress
                ) as person_rank
            FROM edfi.StaffDirectoryElectronicMail seo
                JOIN edfi.Descriptor d
                    ON seo.ElectronicMailTypeDescriptorId = d.DescriptorId
            WHERE seo.ElectronicMailAddress IS NOT NULL
              -- exclude do-not-publish addresses before ranking, so a suppressed preferred
              -- address falls through to the next publishable one
              AND (seo.DoNotPublishIndicator IS NULL OR seo.DoNotPublishIndicator = 0)
        )
        SELECT StaffUSI, EducationOrganizationId, ElectronicMailAddress
        INTO #staff_email
        FROM ranked_staff_email
        WHERE org_rank = 1
        UNION ALL
        -- Person-level fallback row, keyed with a NULL organization, for user rows whose
        -- org (school, or district for staff with no school) has no address of its own.
        -- Org-keyed joins never match it.
        SELECT StaffUSI, CAST(NULL AS BIGINT), ElectronicMailAddress
        FROM ranked_staff_email
        WHERE person_rank = 1;
        CREATE CLUSTERED INDEX IX_tmp_staff_email ON #staff_email (StaffUSI, EducationOrganizationId);

        -- Staff that teach at least one section, per school
        SELECT DISTINCT StaffUSI, SchoolId
        INTO #teaching_staff
        FROM edfi.StaffSectionAssociation;
        CREATE CLUSTERED INDEX IX_tmp_teaching_staff ON #teaching_staff (StaffUSI, SchoolId);

        -- Staff identification codes (additional identifiers like State ID), resolved per
        -- (staff, education organization).
        -- DS 6.1: StaffIdentificationCode gained EducationOrganizationId in its PK, so the
        -- same identifier can be recorded at several organizations. Aggregating by StaffUSI
        -- alone would repeat it once per organization in the userIds array. This mirrors
        -- #student_ids above, which has always been organization-scoped.
        --
        -- The driver also emits one NULL-organization row per staff member, the fallback for
        -- user rows whose org (school, or district for staff with no school) has no
        -- identifiers of its own. Org-keyed joins never match it. The NULL row is deduped
        -- with DISTINCT so an identifier recorded at several organizations still appears
        -- once.
        SELECT
            drv.StaffUSI,
            drv.EducationOrganizationId,
            (
                SELECT
                    JSON_QUERY(
                        (SELECT DISTINCT
                            d.CodeValue AS [type],
                            sic.IdentificationCode AS [identifier]
                         FROM edfi.StaffIdentificationCode sic
                         JOIN edfi.Descriptor d ON sic.StaffIdentificationSystemDescriptorId = d.DescriptorId
                         -- Only identification systems mapped to TRUE (see 02_descriptorMappings.sql).
                         JOIN edfi.descriptormapping mappedstaffidsystem
                             ON mappedstaffidsystem.value = d.CodeValue
                             AND mappedstaffidsystem.namespace = d.Namespace
                             AND mappedstaffidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor'
                             AND mappedstaffidsystem.mappedvalue = 'TRUE'
                             -- FALSE takes precedence: a value mapped to both is hidden.
                             AND NOT EXISTS (SELECT 1 FROM edfi.descriptormapping hiddenstaffidsystem
                                             WHERE hiddenstaffidsystem.value = d.CodeValue
                                               AND hiddenstaffidsystem.namespace = d.Namespace
                                               AND hiddenstaffidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor'
                                               AND hiddenstaffidsystem.mappedvalue = 'FALSE')
                         WHERE sic.StaffUSI = drv.StaffUSI
                           AND (drv.EducationOrganizationId IS NULL
                                OR sic.EducationOrganizationId = drv.EducationOrganizationId)
                         ORDER BY d.CodeValue
                         FOR JSON PATH)
                    )
            ) as ids
        INTO #staff_ids
        FROM (
            SELECT DISTINCT StaffUSI, EducationOrganizationId FROM edfi.StaffIdentificationCode
            UNION ALL
            SELECT DISTINCT StaffUSI, CAST(NULL AS BIGINT) FROM edfi.StaffIdentificationCode
        ) drv;
        CREATE CLUSTERED INDEX IX_tmp_staff_ids ON #staff_ids (StaffUSI, EducationOrganizationId);

        -- OneRoster staff roles, highest first (ONEROSTER-168). When one step of the staff
        -- role resolution finds several mapped classifications, the highest-ranked role wins.
        -- A role a host maps that isn't listed ranks last, alphabetically. A role's sort key
        -- (role_key) is its rank digit followed by its name, so MIN over the keys picks the
        -- winner and still ignores NULLs (unmapped classifications); SUBSTRING(key, 2, ...)
        -- turns the key back into the role.
        SELECT role, [rank]
        INTO #role_rank
        FROM (VALUES
            ('districtAdministrator', 1), ('principal', 2), ('siteAdministrator', 3),
            ('teacher', 4), ('counselor', 5), ('aide', 6)
        ) AS r(role, [rank]);

        -- Staff-classification mapping, deduped to one deterministic MappedValue per
        -- (Namespace, CodeValue) so duplicate DescriptorMapping rows can't fan out the
        -- classification join: the highest-ranked role wins. A no-op when there are no
        -- duplicate mappings.
        SELECT
            m.Namespace,
            m.Value AS CodeValue,
            SUBSTRING(MIN(CAST(ISNULL(rr.[rank], 7) AS VARCHAR(1)) + m.MappedValue), 2, 4000) AS MappedValue,
            MIN(CAST(ISNULL(rr.[rank], 7) AS VARCHAR(1)) + m.MappedValue) AS role_key
        INTO #staff_class_map
        FROM edfi.DescriptorMapping m
            LEFT JOIN #role_rank rr ON rr.role = m.MappedValue
        WHERE m.MappedNamespace = 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor'
        GROUP BY m.Namespace, m.Value;
        CREATE CLUSTERED INDEX IX_tmp_staff_class_map ON #staff_class_map (CodeValue, Namespace);

        -- Staff classification per (staff, school): school-level assignment first,
        -- then LEA-level (COALESCE). May yield >1 row per (staff, school) when a
        -- staff member has multiple assignments; downstream dedupe collapses it.
        -- school_classification and lea_classification keep the two mappings apart so
        -- #staff_school_role can prefer any mapped school assignment over the LEA one.
        SELECT
            ssa.StaffUSI,
            ssa.SchoolId,
            COALESCE(mappedschool.MappedValue, mappedlea.MappedValue) as staff_classification,
            mappedschool.MappedValue as school_classification,
            mappedlea.MappedValue as lea_classification,
            -- sort keys for picking the highest-ranked role (see #role_rank)
            mappedschool.role_key as school_role_key,
            mappedlea.role_key as lea_role_key
        INTO #staff_school_class
        FROM edfi.StaffSchoolAssociation ssa
            JOIN edfi.School school
                ON ssa.SchoolId = school.SchoolId
            LEFT JOIN edfi.StaffEducationOrganizationAssignmentAssociation school_assign
                ON ssa.StaffUSI = school_assign.StaffUSI
                AND ssa.SchoolId = school_assign.EducationOrganizationId
            LEFT JOIN edfi.Descriptor schoolstaffclassificationdescriptor
                ON school_assign.StaffClassificationDescriptorId = schoolstaffclassificationdescriptor.DescriptorId
            LEFT JOIN #staff_class_map mappedschool
                ON mappedschool.CodeValue = schoolstaffclassificationdescriptor.CodeValue
                AND mappedschool.Namespace = schoolstaffclassificationdescriptor.Namespace
            LEFT JOIN edfi.StaffEducationOrganizationAssignmentAssociation lea_assign
                ON ssa.StaffUSI = lea_assign.StaffUSI
                AND school.LocalEducationAgencyId = lea_assign.EducationOrganizationId
            LEFT JOIN edfi.Descriptor leastaffclassificationdescriptor
                ON lea_assign.StaffClassificationDescriptorId = leastaffclassificationdescriptor.DescriptorId
            LEFT JOIN #staff_class_map mappedlea
                ON mappedlea.CodeValue = leastaffclassificationdescriptor.CodeValue
                AND mappedlea.Namespace = leastaffclassificationdescriptor.Namespace
        WHERE school.SchoolId IS NOT NULL;
        CREATE CLUSTERED INDEX IX_tmp_staff_school_class ON #staff_school_class (StaffUSI);

        -- The staff member's overall role (one per staff): the last fallback for a school
        -- that resolves no role of its own below. Ranks the staff member's classifications
        -- across all their schools; if several, the highest-ranked wins (#role_rank).
        SELECT StaffUSI, staff_classification
        INTO #staff_role
        FROM (
            SELECT
                staff_school.StaffUSI,
                -- The source rows are filtered to staff who either have a classification or teach a
                -- section, so an unmapped (NULL) classification means 'teacher'. The COALESCE also
                -- removes the NULL that SQL Server would sort first (PostgreSQL's ASC puts NULLS
                -- LAST), which left a NULL role and kept such staff out of /teachers.
                COALESCE(staff_school.staff_classification, 'teacher') AS staff_classification,
                ROW_NUMBER() OVER(
                    PARTITION BY staff_school.StaffUSI
                    ORDER BY ISNULL(overall_rank.[rank], 7), COALESCE(staff_school.staff_classification, 'teacher')
                ) as seq
            FROM #staff_school_class AS staff_school
                LEFT JOIN #role_rank overall_rank
                    ON overall_rank.role = COALESCE(staff_school.staff_classification, 'teacher')
            -- either has a staff_classification, or teaches a section (at any school)
            WHERE staff_school.staff_classification IS NOT NULL
                OR EXISTS (SELECT 1 FROM #teaching_staff ts WHERE ts.StaffUSI = staff_school.StaffUSI)
        ) x
        WHERE seq = 1;
        CREATE CLUSTERED INDEX IX_tmp_staff_role ON #staff_role (StaffUSI);

        -- One role per (staff, school), so a staff member classified differently at two
        -- schools carries each school's own role on that school's user row and roles entry.
        -- Resolved per school as:
        --   1. the school's mapped classification from its school-level assignments; several
        --      resolve to the highest-ranked (#role_rank), and an unmapped assignment never
        --      displaces a mapped one;
        --   2. else the mapped classification of the assignment to the school's LEA. Resolved
        --      apart from step 1 so an LEA role (e.g. districtAdministrator) never outranks a
        --      mapped school role just because it ranks higher;
        --   3. else 'teacher' when the staff member teaches a section at that school;
        --   4. else the staff member's overall role (#staff_role), so a school with no
        --      classification of its own keeps the role it had before roles were per school.
        SELECT
            per_school.StaffUSI,
            per_school.SchoolId,
            COALESCE(per_school.school_role, sr.staff_classification) AS staff_classification
        INTO #staff_school_role
        FROM (
            SELECT
                ssc.StaffUSI,
                ssc.SchoolId,
                COALESCE(
                    SUBSTRING(MIN(ssc.school_role_key), 2, 4000),
                    SUBSTRING(MIN(ssc.lea_role_key), 2, 4000),
                    CASE WHEN MAX(ts.StaffUSI) IS NOT NULL THEN 'teacher' END
                ) AS school_role
            FROM #staff_school_class ssc
                LEFT JOIN #teaching_staff ts
                    ON ssc.StaffUSI = ts.StaffUSI
                    AND ssc.SchoolId = ts.SchoolId
            GROUP BY ssc.StaffUSI, ssc.SchoolId
        ) per_school
            LEFT JOIN #staff_role sr ON per_school.StaffUSI = sr.StaffUSI;
        CREATE CLUSTERED INDEX IX_tmp_staff_school_role ON #staff_school_role (StaffUSI, SchoolId);

        -- Staff with no school association get their role from their assignment to a
        -- district (LEA), with that district as their org: one row per district whose
        -- classification maps. Several mapped classifications at one district resolve to the
        -- highest-ranked role.
        SELECT
            lea_assign.StaffUSI,
            lea.LocalEducationAgencyId,
            SUBSTRING(MIN(mappeddistrict.role_key), 2, 4000) AS staff_classification,
            MAX(lea_assign.CreateDate) AS CreateDate
        INTO #district_staff_role
        FROM edfi.StaffEducationOrganizationAssignmentAssociation lea_assign
            JOIN edfi.LocalEducationAgency lea
                ON lea_assign.EducationOrganizationId = lea.LocalEducationAgencyId
            JOIN edfi.Descriptor districtstaffclassificationdescriptor
                ON lea_assign.StaffClassificationDescriptorId = districtstaffclassificationdescriptor.DescriptorId
            JOIN #staff_class_map mappeddistrict
                ON mappeddistrict.CodeValue = districtstaffclassificationdescriptor.CodeValue
                AND mappeddistrict.Namespace = districtstaffclassificationdescriptor.Namespace
        WHERE NOT EXISTS (SELECT 1 FROM edfi.StaffSchoolAssociation ssa WHERE ssa.StaffUSI = lea_assign.StaffUSI)
        GROUP BY lea_assign.StaffUSI, lea.LocalEducationAgencyId;

        -- Staff org associations: their schools, each carrying that school's own
        -- classification, and, for staff with no school, their districts. OrgId is a school
        -- or a district (LEA) ID. UNION also dedupes.
        SELECT
            ssa.StaffUSI,
            ssa.SchoolId AS OrgId,
            sr.staff_classification,
            ssa.CreateDate
        INTO #staff_orgs
        FROM edfi.StaffSchoolAssociation ssa
            LEFT JOIN #staff_school_role sr
                ON ssa.StaffUSI = sr.StaffUSI
                AND ssa.SchoolId = sr.SchoolId
        UNION
        SELECT
            StaffUSI,
            LocalEducationAgencyId AS OrgId,
            staff_classification,
            CreateDate
        FROM #district_staff_role;
        CREATE CLUSTERED INDEX IX_tmp_staff_orgs ON #staff_orgs (StaffUSI, OrgId);

        -- Staff primary org (most recently created assignment)
        SELECT StaffUSI, OrgId
        INTO #staff_primary_org
        FROM (
            SELECT
                so.StaffUSI,
                so.OrgId,
                ROW_NUMBER() OVER (
                    PARTITION BY so.StaffUSI
                    ORDER BY so.CreateDate DESC, so.OrgId
                ) AS seq
            FROM #staff_orgs so
        ) ranked
        WHERE seq = 1;
        CREATE CLUSTERED INDEX IX_tmp_staff_primary_org ON #staff_primary_org (StaffUSI);

        -- Distinct (staff, org, classification) so multiple associations to the same
        -- school do not duplicate the org in roles.
        SELECT
            StaffUSI,
            OrgId,
            staff_classification,
            LOWER(CONVERT(VARCHAR(32), HASHBYTES('MD5', CAST(OrgId AS VARCHAR(MAX)) COLLATE Latin1_General_BIN), 2)) AS sourcedid
        INTO #staff_orgs_distinct
        FROM #staff_orgs
        GROUP BY StaffUSI, OrgId, staff_classification;
        CREATE CLUSTERED INDEX IX_tmp_staff_orgs_distinct ON #staff_orgs_distinct (StaffUSI);

        -- roles JSON per staff (set-based STRING_AGG). A NULL classification omits the
        -- "role" key, matching the prior FOR JSON output.
        SELECT
            sod.StaffUSI,
            '[' + STRING_AGG(
                CAST(
                    '{"roleType":"' +
                    CASE WHEN spo.OrgId IS NOT NULL AND sod.OrgId = spo.OrgId
                         THEN 'primary' ELSE 'secondary' END + '"' +
                    ISNULL(',"role":"' + sod.staff_classification + '"', '') +
                    ',"org":{"href":"/orgs/' + sod.sourcedid +
                    '","sourcedId":"' + sod.sourcedid + '","type":"org"}}'
                AS NVARCHAR(MAX)),
                ','
            ) WITHIN GROUP (ORDER BY sod.OrgId) + ']' AS roles
        INTO #staff_orgs_agg
        FROM #staff_orgs_distinct sod
            LEFT JOIN #staff_primary_org spo ON spo.StaffUSI = sod.StaffUSI
        GROUP BY sod.StaffUSI;
        CREATE CLUSTERED INDEX IX_tmp_staff_orgs_agg ON #staff_orgs_agg (StaffUSI);

        -- Distinct (staff, org): one user row per school, or per district for staff with no
        -- school, with that org's role
        SELECT DISTINCT StaffUSI, OrgId, staff_classification
        INTO #staff_user_orgs
        FROM #staff_orgs;
        CREATE CLUSTERED INDEX IX_tmp_staff_user_orgs ON #staff_user_orgs (StaffUSI, OrgId);

        -- ---- Contacts / Parents --------------------------------------------

        -- Preferred contact email (primary, publishable)
        SELECT ContactUSI, ElectronicMailAddress
        INTO #contact_email
        FROM (
            SELECT DISTINCT
                ceo.ContactUSI,
                ceo.ElectronicMailAddress,
                ROW_NUMBER() OVER (
                    PARTITION BY ceo.ContactUSI
                    ORDER BY ceo.ElectronicMailAddress
                ) as email_rank
            FROM edfi.ContactElectronicMail ceo
            WHERE ceo.PrimaryEmailAddressIndicator = 1
                AND ceo.DoNotPublishIndicator = 0
                AND ceo.ElectronicMailAddress IS NOT NULL
        ) x
        WHERE x.email_rank = 1;
        CREATE CLUSTERED INDEX IX_tmp_contact_email ON #contact_email (ContactUSI);

        -- Contact org associations, deduped to one row per (contact, school) first, so a
        -- contact linked to a student with multiple enrollments (or to two students at
        -- the same school) does not fan out or duplicate the org in the parent's roles.
        SELECT
            ContactUSI,
            SchoolId,
            ROW_NUMBER() OVER (
                PARTITION BY ContactUSI
                ORDER BY max_entrydate DESC, SchoolId
            ) AS seq
        INTO #contact_orgs
        FROM (
            SELECT
                sca.ContactUSI,
                s.SchoolId,
                MAX(ssa.EntryDate) AS max_entrydate
            FROM edfi.StudentContactAssociation sca
            JOIN edfi.StudentSchoolAssociation ssa ON sca.StudentUSI = ssa.StudentUSI
            JOIN edfi.School s ON ssa.SchoolId = s.SchoolId
            GROUP BY sca.ContactUSI, s.SchoolId
        ) distinct_contact_school;
        CREATE CLUSTERED INDEX IX_tmp_contact_orgs ON #contact_orgs (ContactUSI);

        -- Contact primary org (keys the single contact user row)
        SELECT ContactUSI, SchoolId
        INTO #contact_primary_org
        FROM #contact_orgs
        WHERE seq = 1;
        CREATE CLUSTERED INDEX IX_tmp_contact_primary_org ON #contact_primary_org (ContactUSI);

        -- roles JSON per contact
        SELECT
            co.ContactUSI,
            '[' + STRING_AGG(
                CAST(
                '{"roleType":"primary","role":"parent","org":{"href":"/orgs/' +
                    LOWER(CONVERT(VARCHAR(32), HASHBYTES('MD5', CAST(co.SchoolId AS VARCHAR(MAX)) COLLATE Latin1_General_BIN), 2)) +
                    '","sourcedId":"' +
                    LOWER(CONVERT(VARCHAR(32), HASHBYTES('MD5', CAST(co.SchoolId AS VARCHAR(MAX)) COLLATE Latin1_General_BIN), 2)) +
                    '","type":"org"}}'
                AS NVARCHAR(MAX)), ','
            ) WITHIN GROUP (ORDER BY co.SchoolId) + ']' AS roles
        INTO #parent_roles
        FROM #contact_orgs co
        GROUP BY co.ContactUSI;
        CREATE CLUSTERED INDEX IX_tmp_parent_roles ON #parent_roles (ContactUSI);

        -- Populate staging from the #temp tables: three inserts (one per user type),
        -- each planned independently. Column order matches #staging_users.

        -- Students
        INSERT INTO #staging_users
        SELECT
            LOWER(CONVERT(
                VARCHAR(32),
                HASHBYTES(
                    'MD5',
                    CONVERT(
                        VARCHAR(4000),
                        CASE
                            WHEN so.SchoolId IS NOT NULL THEN
                                'STU-' + CONVERT(VARCHAR(256), s.StudentUniqueId) + '-' + CONVERT(VARCHAR(20), so.SchoolId)
                            ELSE
                                'STU-' + CONVERT(VARCHAR(256), s.StudentUniqueId)
                        END
                    ) COLLATE Latin1_General_BIN
                ),
                2
            )) AS sourcedId,
            'active' AS status,
            s.LastModifiedDate AS dateLastModified,
            NULL AS userMasterIdentifier,
            CASE WHEN se.ElectronicMailAddress IS NULL THEN '' ELSE se.ElectronicMailAddress END AS username,
            CASE
                WHEN si.ids IS NOT NULL THEN
                    '[{"type":"studentUniqueId","identifier":"' + CAST(s.StudentUniqueId AS NVARCHAR(256)) + '"},' +
                    SUBSTRING(si.ids, 2, LEN(si.ids) - 1)
                ELSE
                    '[{"type":"studentUniqueId","identifier":"' + CAST(s.StudentUniqueId AS NVARCHAR(256)) + '"}]'
            END AS userIds,
            'true' AS enabledUser,
            s.FirstName AS givenName,
            s.LastSurname AS familyName,
            s.MiddleName AS middleName,
            s.PreferredFirstName AS preferredFirstName,
            NULL AS preferredMiddleName,
            s.PreferredLastSurname AS preferredLastName,
            NULL AS pronouns,
            'student' AS role,
            soa.roles AS roles,
            NULL AS userProfiles,
            CAST(s.StudentUniqueId AS NVARCHAR(256)) AS identifier,
            se.ElectronicMailAddress AS email,
            NULL AS sms,
            NULL AS phone,
            NULL AS agents,
            CASE
                WHEN sg.grade_level IS NOT NULL THEN '["' + sg.grade_level + '"]'
                ELSE NULL
            END AS grades,
            NULL AS password,
            so.SchoolId AS educationOrganizationId,
            s.StudentUSI AS participantUSI,
            JSON_QUERY(
                '{"edfi":{"resource":"students","naturalKey":{"studentUniqueId":"' + CAST(s.StudentUniqueId AS NVARCHAR(256)) + '"},"educationOrganizationId":' +
                    ISNULL(CONVERT(VARCHAR(20), so.SchoolId), 'null') +
                '}}'
            ) AS metadata
        FROM edfi.Student s
            LEFT JOIN #student_email se ON s.StudentUSI = se.StudentUSI
            LEFT JOIN #student_grade sg ON s.StudentUSI = sg.StudentUSI
            -- dedupe to one row per (student, school): a student with multiple
            -- associations to the same school (e.g. re-enrollments) must not
            -- duplicate the school-keyed user sourcedId. Inner join: OneRoster requires a
            -- role, which comes from a school, so students with no school association are
            -- left out.
            JOIN #student_school so ON s.StudentUSI = so.StudentUSI
            LEFT JOIN #student_ids si ON s.StudentUSI = si.StudentUSI AND so.SchoolId = si.EducationOrganizationId
            LEFT JOIN #student_orgs_agg soa ON s.StudentUSI = soa.StudentUSI;

        -- Staff
        INSERT INTO #staging_users
        SELECT
            LOWER(CONVERT(
                VARCHAR(32),
                HASHBYTES(
                    'MD5',
                    CONVERT(
                        VARCHAR(4000),
                        CASE
                            WHEN sso.OrgId IS NULL THEN
                                'STA-' + CONVERT(VARCHAR(256), st.StaffUniqueId)
                            ELSE
                                'STA-' + CONVERT(VARCHAR(256), st.StaffUniqueId) + '-' + CONVERT(VARCHAR(20), sso.OrgId)
                        END
                    ) COLLATE Latin1_General_BIN
                ),
                2
            )) AS sourcedId,
            'active' AS status,
            st.LastModifiedDate AS dateLastModified,
            NULL AS userMasterIdentifier,
            CASE WHEN COALESCE(ste.ElectronicMailAddress, ste_any.ElectronicMailAddress) IS NULL THEN ''
                 ELSE COALESCE(ste.ElectronicMailAddress, ste_any.ElectronicMailAddress) END AS username,
            CASE
                WHEN COALESCE(si.ids, si_any.ids) IS NOT NULL THEN
                    '[{"type":"staffUniqueId","identifier":"' + CAST(st.StaffUniqueId AS NVARCHAR(256)) + '"},' +
                    SUBSTRING(COALESCE(si.ids, si_any.ids), 2, LEN(COALESCE(si.ids, si_any.ids)) - 1)
                ELSE
                    '[{"type":"staffUniqueId","identifier":"' + CAST(st.StaffUniqueId AS NVARCHAR(256)) + '"}]'
            END AS userIds,
            'true' AS enabledUser,
            st.FirstName AS givenName,
            st.LastSurname AS familyName,
            st.MiddleName AS middleName,
            st.PreferredFirstName AS preferredFirstName,
            NULL AS preferredMiddleName,
            st.PreferredLastSurname AS preferredLastName,
            NULL AS pronouns,
            sso.staff_classification AS role,
            stoa.roles AS roles,
            NULL AS userProfiles,
            CAST(st.StaffUniqueId AS NVARCHAR(256)) AS identifier,
            COALESCE(ste.ElectronicMailAddress, ste_any.ElectronicMailAddress) AS email,
            NULL AS sms,
            NULL AS phone,
            NULL AS agents,
            NULL AS grades,
            NULL AS password,
            sso.OrgId AS educationOrganizationId,
            st.StaffUSI AS participantUSI,
            JSON_QUERY(
                '{"edfi":' +
                    '{"resource":"staffs",' +
                    '"naturalKey":{"staffUniqueId":"' + CAST(st.staffUniqueId AS NVARCHAR(256)) + '"},' +
                    '"staffClassification":' + ISNULL('"' + sso.staff_classification + '"', 'null') + ',' +
                    '"educationOrganizationId":' + ISNULL(CONVERT(VARCHAR(20), sso.OrgId), 'null') + '}' +
                '}'
            ) AS metadata
        FROM edfi.staff st
            -- #staff_user_orgs must be joined before #staff_email and #staff_ids: both are
            -- organization-scoped in DS 6.1 and their ON clauses reference sso.OrgId,
            -- which T-SQL requires to be in scope already. It gives one row per org (school,
            -- or district for staff with no school), with that org's role.
            --
            -- Each is joined twice: once on the row's own org, and once on the person-level
            -- fallback row (EducationOrganizationId NULL). The COALESCE in the select list
            -- prefers the org's own value and falls back to the person-wide one when the org
            -- has none -- which covers staff whose email or identifiers are recorded only at
            -- another organization (e.g. the LEA or SEA). Without the fallback those staff
            -- would lose their email, username and identifiers on every row.
            JOIN #staff_user_orgs sso ON st.StaffUSI = sso.StaffUSI
            LEFT JOIN #staff_email ste ON st.staffusi = ste.staffusi
                AND ste.EducationOrganizationId = sso.OrgId
            LEFT JOIN #staff_email ste_any ON st.staffusi = ste_any.staffusi
                AND ste_any.EducationOrganizationId IS NULL
            LEFT JOIN #staff_ids si ON st.StaffUSI = si.StaffUSI
                AND si.EducationOrganizationId = sso.OrgId
            LEFT JOIN #staff_ids si_any ON st.StaffUSI = si_any.StaffUSI
                AND si_any.EducationOrganizationId IS NULL
            LEFT JOIN #staff_orgs_agg stoa ON st.StaffUSI = stoa.StaffUSI
            -- OneRoster requires a role. Leave out staff rows with none: no mapped classification
            -- and no section anywhere. Staff with no school and no mapped district role have no
            -- row at all.
            WHERE sso.staff_classification IS NOT NULL;

        -- Parents/Contacts
        INSERT INTO #staging_users
        SELECT
            LOWER(CONVERT(
                VARCHAR(32),
                HASHBYTES(
                    'MD5',
                    CONVERT(
                        VARCHAR(4000),
                        CASE
                            WHEN cpo.SchoolId IS NULL THEN
                                'PAR-' + CONVERT(VARCHAR(256), c.contactUniqueId)
                            ELSE
                                'PAR-' + CONVERT(VARCHAR(256), c.contactUniqueId) + '-' + CONVERT(VARCHAR(20), cpo.SchoolId)
                        END
                    ) COLLATE Latin1_General_BIN
                ),
                2
            )) AS sourcedId,
            'active' AS status,
            c.lastmodifieddate AS dateLastModified,
            NULL AS userMasterIdentifier,
            CASE WHEN ce.electronicmailaddress IS NULL THEN '' ELSE ce.electronicmailaddress END AS username,
            '[{"type":"contactUniqueId","identifier":"' + CAST(c.contactUniqueId AS NVARCHAR(256)) + '"}]' AS userIds,
            'true' AS enabledUser,
            c.firstname AS givenName,
            c.lastsurname AS familyName,
            c.middlename AS middleName,
            c.preferredfirstname AS preferredFirstName,
            NULL AS preferredMiddleName,
            c.preferredlastsurname AS preferredLastName,
            NULL AS pronouns,
            'parent' AS role,
            pr.roles AS roles,
            NULL AS userProfiles,
            CAST(c.contactuniqueid AS NVARCHAR(256)) AS identifier,
            ce.electronicmailaddress AS email,
            NULL AS sms,
            NULL AS phone,
            NULL AS agents,
            NULL AS grades,
            NULL AS password,
            cpo.SchoolId AS educationOrganizationId,
            c.ContactUSI AS participantUSI,
            JSON_QUERY(
                '{"edfi":{"resource":"contacts","naturalKey":{"contactUniqueId":"' + CAST(c.contactUniqueId AS NVARCHAR(256)) + '"},"educationOrganizationId":' +
                    ISNULL(CONVERT(VARCHAR(20), cpo.SchoolId), 'null') +
                '}}'
            ) AS metadata
        FROM edfi.contact c
            LEFT JOIN #contact_email ce ON c.contactusi = ce.contactusi
            LEFT JOIN #parent_roles pr ON c.ContactUSI = pr.ContactUSI
            -- inner join: contacts with no student at any school have no role, so they are left out
            JOIN #contact_primary_org cpo ON c.ContactUSI = cpo.ContactUSI
        ;

        -- Enforce sourcedId uniqueness once, after load - cheaper than a clustered key
        -- on the random MD5, and fails fast on duplicates before the swap.
        CREATE UNIQUE NONCLUSTERED INDEX IX_staging_users_sourcedId
            ON #staging_users (sourcedId);

        SET @RowCount = (SELECT COUNT(*) FROM #staging_users);

        -- Atomic swap
        BEGIN TRANSACTION;
            TRUNCATE TABLE oneroster12.users;

            INSERT INTO oneroster12.users
            SELECT * FROM #staging_users;

        COMMIT TRANSACTION;

        -- Update history with success
        UPDATE oneroster12.refresh_history
        SET refresh_end = GETDATE(),
            status = 'Success',
            row_count = @RowCount
        WHERE history_id = @HistoryID;

    END TRY
    BEGIN CATCH
        -- Rollback any open transaction
        IF @@TRANCOUNT > 0
            ROLLBACK TRANSACTION;

        SELECT
            @ErrorMessage = ERROR_MESSAGE(),
            @ErrorSeverity = ERROR_SEVERITY(),
            @ErrorState = ERROR_STATE();

        -- Log error
        INSERT INTO oneroster12.refresh_errors
            (table_name, error_message, error_severity, error_state, error_procedure, error_line)
        VALUES
            ('users', @ErrorMessage, @ErrorSeverity, @ErrorState,
             'sp_refresh_users', ERROR_LINE());

        -- Update history with failure
        UPDATE oneroster12.refresh_history
        SET refresh_end = GETDATE(),
            status = 'Failed'
        WHERE history_id = @HistoryID;

        -- Re-raise error
        RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
    END CATCH;
END;
