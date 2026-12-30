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
    educationOrganizationId INT NULL,
    participantUSI INT NULL,
    email NVARCHAR(256) NULL,
    sms NVARCHAR(32) NULL,
    phone NVARCHAR(32) NULL,
    agents NVARCHAR(MAX) NULL, -- JSON array (not populated yet)
    grades NVARCHAR(MAX) NULL, -- JSON array or comma-separated
    password NVARCHAR(256) NULL,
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
IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_educationOrganizationId')
BEGIN
    CREATE INDEX IX_users_educationOrganizationId ON oneroster12.users (educationOrganizationId) WHERE educationOrganizationId IS NOT NULL;
    PRINT '  ✓ Created IX_users_educationOrganizationId on users';
END;

IF NOT EXISTS (SELECT * FROM sys.indexes WHERE object_id = OBJECT_ID('oneroster12.users') AND name = 'IX_users_participantUSI')
BEGIN
    CREATE INDEX IX_users_participantUSI ON oneroster12.users (participantUSI) WHERE participantUSI IS NOT NULL;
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
            educationOrganizationId INT NULL,
            participantUSI INT NULL,
            email NVARCHAR(256) NULL,
            sms NVARCHAR(32) NULL,
            phone NVARCHAR(32) NULL,
            agents NVARCHAR(MAX) NULL,
            grades NVARCHAR(MAX) NULL,
            password NVARCHAR(256) NULL,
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

        -- Student identification codes (JSON array per student/edorg)
        SELECT
            seoa_sid.StudentUSI,
            seoa_sid.EducationOrganizationId,
            (SELECT
                d2.CodeValue AS type,
                seoa_sid2.IdentificationCode AS identifier
             FROM edfi.StudentEducationOrganizationAssociationStudentIdentificationCode seoa_sid2
                JOIN edfi.Descriptor d2 ON seoa_sid2.StudentIdentificationSystemDescriptorId = d2.DescriptorId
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
             WHERE seoa_sid2.StudentUSI = seoa_sid.StudentUSI
               AND seoa_sid2.EducationOrganizationId = seoa_sid.EducationOrganizationId
             ORDER BY d2.CodeValue
             FOR JSON PATH) AS ids
        INTO #student_ids
        FROM edfi.StudentEducationOrganizationAssociationStudentIdentificationCode seoa_sid
        GROUP BY seoa_sid.StudentUSI, seoa_sid.EducationOrganizationId;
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

        -- Preferred student email (Home/Personal first)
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
            FROM edfi.StudentEducationOrganizationAssociationElectronicMail seo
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

        -- Preferred staff email (Work first)
        SELECT StaffUSI, ElectronicMailAddress
        INTO #staff_email
        FROM (
            SELECT DISTINCT
                seo.StaffUSI,
                seo.ElectronicMailAddress,
                ROW_NUMBER() OVER (
                    PARTITION BY seo.StaffUSI
                    ORDER BY
                        CASE WHEN d.CodeValue = 'Work' THEN 1 ELSE 2 END,
                        d.CodeValue
                ) as email_rank
            FROM edfi.StaffElectronicMail seo
                JOIN edfi.Descriptor d
                    ON seo.ElectronicMailTypeDescriptorId = d.DescriptorId
            WHERE seo.ElectronicMailAddress IS NOT NULL
              -- exclude do-not-publish addresses before ranking, so a suppressed preferred
              -- address falls through to the next publishable one
              AND (seo.DoNotPublishIndicator IS NULL OR seo.DoNotPublishIndicator = 0)
        ) x
        WHERE x.email_rank = 1;
        CREATE CLUSTERED INDEX IX_tmp_staff_email ON #staff_email (StaffUSI);

        -- Staff that teach at least one section, per school
        SELECT DISTINCT StaffUSI, SchoolId
        INTO #teaching_staff
        FROM edfi.StaffSectionAssociation;
        CREATE CLUSTERED INDEX IX_tmp_teaching_staff ON #teaching_staff (StaffUSI, SchoolId);

        -- Staff identification codes (additional identifiers like State ID)
        SELECT
            StaffUSI,
            (
                SELECT
                    JSON_QUERY(
                        (SELECT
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
                         WHERE sic.StaffUSI = staff_main.StaffUSI
                         ORDER BY d.CodeValue
                         FOR JSON PATH)
                    )
            ) as ids
        INTO #staff_ids
        FROM (SELECT DISTINCT StaffUSI FROM edfi.Staff) staff_main;
        CREATE CLUSTERED INDEX IX_tmp_staff_ids ON #staff_ids (StaffUSI);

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

        -- ---- Parents --------------------------------------------------------

        -- Preferred parent email (primary, publishable)
        SELECT ParentUSI, ElectronicMailAddress
        INTO #parent_email
        FROM (
            SELECT DISTINCT
                ceo.ParentUSI,
                ceo.ElectronicMailAddress,
                ROW_NUMBER() OVER (
                    PARTITION BY ceo.ParentUSI
                    ORDER BY ceo.ElectronicMailAddress
                ) as email_rank
            FROM edfi.ParentElectronicMail ceo
            WHERE ceo.PrimaryEmailAddressIndicator = 1
                AND ceo.DoNotPublishIndicator = 0
                AND ceo.ElectronicMailAddress IS NOT NULL
        ) x
        WHERE x.email_rank = 1;
        CREATE CLUSTERED INDEX IX_tmp_parent_email ON #parent_email (ParentUSI);

        -- Parent org associations, deduped to one row per (parent, school) first, so a
        -- parent linked to a student with multiple enrollments (or to two students at
        -- the same school) does not fan out or duplicate the org in the parent's roles.
        SELECT
            ParentUSI,
            SchoolId,
            ROW_NUMBER() OVER (
                PARTITION BY ParentUSI
                ORDER BY max_entrydate DESC, SchoolId
            ) AS seq
        INTO #parent_orgs
        FROM (
            SELECT
                sca.ParentUSI,
                s.SchoolId,
                MAX(ssa.EntryDate) AS max_entrydate
            FROM edfi.StudentParentAssociation sca
            JOIN edfi.StudentSchoolAssociation ssa ON sca.StudentUSI = ssa.StudentUSI
            JOIN edfi.School s ON ssa.SchoolId = s.SchoolId
            GROUP BY sca.ParentUSI, s.SchoolId
        ) distinct_parent_school;
        CREATE CLUSTERED INDEX IX_tmp_parent_orgs ON #parent_orgs (ParentUSI);

        -- Parent primary org (keys the single parent user row)
        SELECT ParentUSI, SchoolId
        INTO #parent_primary_org
        FROM #parent_orgs
        WHERE seq = 1;
        CREATE CLUSTERED INDEX IX_tmp_parent_primary_org ON #parent_primary_org (ParentUSI);

        -- roles JSON per parent
        SELECT
            po.ParentUSI,
            '[' + STRING_AGG(
                CAST(
                '{"roleType":"primary","role":"parent","org":{"href":"/orgs/' +
                    LOWER(CONVERT(VARCHAR(32), HASHBYTES('MD5', CAST(po.SchoolId AS VARCHAR(MAX)) COLLATE Latin1_General_BIN), 2)) +
                    '","sourcedId":"' +
                    LOWER(CONVERT(VARCHAR(32), HASHBYTES('MD5', CAST(po.SchoolId AS VARCHAR(MAX)) COLLATE Latin1_General_BIN), 2)) +
                    '","type":"org"}}'
                AS NVARCHAR(MAX)), ','
            ) + ']' AS roles
        INTO #parent_roles
        FROM #parent_orgs po
        GROUP BY po.ParentUSI;
        CREATE CLUSTERED INDEX IX_tmp_parent_roles ON #parent_roles (ParentUSI);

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
            NULL AS preferredFirstName, -- DS4 doesn't have PreferredFirstName column
            NULL AS preferredMiddleName,
            NULL AS preferredLastName, -- DS4 doesn't have PreferredLastSurname column
            NULL AS pronouns,
            'student' AS role,
            soa.roles AS roles,
            NULL AS userProfiles,
            CAST(s.StudentUniqueId AS NVARCHAR(256)) AS identifier,
            so.SchoolId AS educationOrganizationId,
            s.StudentUSI AS participantUSI,
            se.ElectronicMailAddress AS email,
            NULL AS sms,
            NULL AS phone,
            NULL AS agents,
            CASE
                WHEN sg.grade_level IS NOT NULL THEN '["' + sg.grade_level + '"]'
                ELSE NULL
            END AS grades,
            NULL AS password,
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
            CASE WHEN ste.ElectronicMailAddress IS NULL THEN '' ELSE ste.ElectronicMailAddress END AS username,
            CASE
                WHEN si.ids IS NOT NULL THEN
                    '[{"type":"staffUniqueId","identifier":"' + CAST(st.StaffUniqueId AS NVARCHAR(256)) + '"},' +
                    SUBSTRING(si.ids, 2, LEN(si.ids) - 1)
                ELSE
                    '[{"type":"staffUniqueId","identifier":"' + CAST(st.StaffUniqueId AS NVARCHAR(256)) + '"}]'
            END AS userIds,
            'true' AS enabledUser,
            st.FirstName AS givenName,
            st.LastSurname AS familyName,
            st.MiddleName AS middleName,
            NULL AS preferredFirstName, -- DS4 doesn't have PreferredFirstName column
            NULL AS preferredMiddleName,
            NULL AS preferredLastName, -- DS4 doesn't have PreferredLastSurname column
            NULL AS pronouns,
            sso.staff_classification AS role,
            stoa.roles AS roles,
            NULL AS userProfiles,
            CAST(st.StaffUniqueId AS NVARCHAR(256)) AS identifier,
            sso.OrgId AS educationOrganizationId,
            st.StaffUSI AS participantUSI,
            ste.ElectronicMailAddress AS email,
            NULL AS sms,
            NULL AS phone,
            NULL AS agents,
            NULL AS grades,
            NULL AS password,
            JSON_QUERY(
                '{"edfi":' +
                    '{"resource":"staffs",' +
                    '"naturalKey":{"staffUniqueId":"' + CAST(st.staffUniqueId AS NVARCHAR(256)) + '"},' +
                    '"staffClassification":' + ISNULL('"' + sso.staff_classification + '"', 'null') + ',' +
                    '"educationOrganizationId":' + ISNULL(CONVERT(VARCHAR(20), sso.OrgId), 'null') + '}' +
                '}'
            ) AS metadata
        FROM edfi.staff st
            LEFT JOIN #staff_email ste ON st.staffusi = ste.staffusi
            LEFT JOIN #staff_ids si ON st.StaffUSI = si.StaffUSI
            LEFT JOIN #staff_orgs_agg stoa ON st.StaffUSI = stoa.StaffUSI
            -- one row per org (school, or district for staff with no school), with that org's role
            JOIN #staff_user_orgs sso ON st.StaffUSI = sso.StaffUSI
            -- OneRoster requires a role. Leave out staff rows with none: no mapped classification
            -- and no section anywhere. Staff with no school and no mapped district role have no
            -- row at all.
            WHERE sso.staff_classification IS NOT NULL;

        -- Parents
        INSERT INTO #staging_users
        SELECT
            LOWER(CONVERT(
                VARCHAR(32),
                HASHBYTES(
                    'MD5',
                    CONVERT(
                        VARCHAR(4000),
                        CASE
                            WHEN ppo.SchoolId IS NOT NULL THEN
                                'PAR-' + CONVERT(VARCHAR(256), p.parentUniqueId) + '-' + CONVERT(VARCHAR(20), ppo.SchoolId)
                            ELSE
                                'PAR-' + CONVERT(VARCHAR(256), p.parentUniqueId)
                        END
                    ) COLLATE Latin1_General_BIN
                ),
                2
            )) AS sourcedId,
            'active' AS status,
            p.lastmodifieddate AS dateLastModified,
            NULL AS userMasterIdentifier,
            CASE WHEN ce.electronicmailaddress IS NULL THEN '' ELSE ce.electronicmailaddress END AS username,
            '[{"type":"parentUniqueId","identifier":"' + CAST(p.parentUniqueId AS NVARCHAR(256)) + '"}]' AS userIds,
            'true' AS enabledUser,
            p.firstname AS givenName,
            p.lastsurname AS familyName,
            p.middlename AS middleName,
            NULL AS preferredFirstName, -- DS4 doesn't have preferredfirstname column
            NULL AS preferredMiddleName,
            NULL AS preferredLastName, -- DS4 doesn't have preferredlastsurname column
            NULL AS pronouns,
            'parent' AS role,
            pr.roles AS roles,
            NULL AS userProfiles,
            CAST(p.parentuniqueid AS NVARCHAR(256)) AS identifier,
            ppo.SchoolId AS educationOrganizationId,
            p.ParentUSI AS participantUSI,
            ce.electronicmailaddress AS email,
            NULL AS sms,
            NULL AS phone,
            NULL AS agents,
            NULL AS grades,
            NULL AS password,
            JSON_QUERY(
                '{"edfi":{"resource":"parents","naturalKey":{"parentUniqueId":"' + CAST(p.parentUniqueId AS NVARCHAR(256)) + '"},"educationOrganizationId":' +
                    ISNULL(CONVERT(VARCHAR(20), ppo.SchoolId), 'null') +
                '}}'
            ) AS metadata
        FROM edfi.parent p
            LEFT JOIN #parent_email ce ON p.parentusi = ce.parentusi
            LEFT JOIN #parent_roles pr ON p.ParentUSI = pr.ParentUSI
            -- inner join: parents with no student at any school have no role, so they are left out
            JOIN #parent_primary_org ppo ON p.ParentUSI = ppo.ParentUSI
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
