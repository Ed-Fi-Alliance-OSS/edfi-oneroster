-- SPDX-License-Identifier: Apache-2.0
-- Licensed to 1EdTech Consortium, Inc. under one or more agreements.
-- 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
-- See the LICENSE and NOTICES files in the project root for more information.

-- Bruno-only test data for the userIds allowlist (ONEROSTER-163, ONEROSTER-166). Not part of
-- the shipped sample data or the deploy scripts. Safe to run more than once.
--
-- Adds one student and one staff member at school 255901107 (in LEA 255901, which the test
-- API clients are scoped to). Each gets identification codes from SSN, State, District and a
-- custom namespace with no descriptor mapping; the staff member also gets Medicaid. Only State
-- and District are mapped to TRUE, so the tests in tests/oneroster/users expect userIds to
-- hold the unique ID, then District, then State.
--
-- DS 4.0: student identification codes belong to the student's
-- StudentEducationOrganizationAssociation with the school; staff codes are person-level.

-- sqlcmd starts with QUOTED_IDENTIFIER off; inserts into edfi.Descriptor (indexed computed Uri
-- column) need it on, as in the deploy scripts.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;

-- Custom identification systems in a namespace no mapping covers.
INSERT INTO edfi.Descriptor (Namespace, CodeValue, ShortDescription, Description, Discriminator)
SELECT v.Namespace, N'Badge', N'Badge', N'Bruno test system with no OneRoster mapping', v.Discriminator
FROM (VALUES
    (N'uri://oneroster-test.org/StudentIdentificationSystemDescriptor', N'edfi.StudentIdentificationSystemDescriptor'),
    (N'uri://oneroster-test.org/StaffIdentificationSystemDescriptor', N'edfi.StaffIdentificationSystemDescriptor')
) AS v(Namespace, Discriminator)
WHERE NOT EXISTS (
    SELECT 1 FROM edfi.Descriptor d WHERE d.Namespace = v.Namespace AND d.CodeValue = N'Badge'
);

INSERT INTO edfi.StudentIdentificationSystemDescriptor (StudentIdentificationSystemDescriptorId)
SELECT d.DescriptorId FROM edfi.Descriptor d
WHERE d.Namespace = N'uri://oneroster-test.org/StudentIdentificationSystemDescriptor' AND d.CodeValue = N'Badge'
    AND NOT EXISTS (SELECT 1 FROM edfi.StudentIdentificationSystemDescriptor x
                    WHERE x.StudentIdentificationSystemDescriptorId = d.DescriptorId);

INSERT INTO edfi.StaffIdentificationSystemDescriptor (StaffIdentificationSystemDescriptorId)
SELECT d.DescriptorId FROM edfi.Descriptor d
WHERE d.Namespace = N'uri://oneroster-test.org/StaffIdentificationSystemDescriptor' AND d.CodeValue = N'Badge'
    AND NOT EXISTS (SELECT 1 FROM edfi.StaffIdentificationSystemDescriptor x
                    WHERE x.StaffIdentificationSystemDescriptorId = d.DescriptorId);

-- Student enrolled at the school.
INSERT INTO edfi.Student (StudentUniqueId, FirstName, LastSurname, BirthDate)
SELECT N'ONEROSTER166-STUDENT', N'Seeded', N'Student', '2010-01-01'
WHERE NOT EXISTS (SELECT 1 FROM edfi.Student WHERE StudentUniqueId = N'ONEROSTER166-STUDENT');

DECLARE @StudentUSI INT = (SELECT StudentUSI FROM edfi.Student WHERE StudentUniqueId = N'ONEROSTER166-STUDENT');

INSERT INTO edfi.StudentSchoolAssociation (StudentUSI, SchoolId, EntryDate, EntryGradeLevelDescriptorId)
SELECT @StudentUSI, 255901107, '2024-08-01',
    (SELECT MIN(GradeLevelDescriptorId) FROM edfi.GradeLevelDescriptor)
WHERE NOT EXISTS (SELECT 1 FROM edfi.StudentSchoolAssociation
                  WHERE StudentUSI = @StudentUSI AND SchoolId = 255901107 AND EntryDate = '2024-08-01');

INSERT INTO edfi.StudentEducationOrganizationAssociation (StudentUSI, EducationOrganizationId, SexDescriptorId)
SELECT @StudentUSI, 255901107,
    (SELECT MIN(SexDescriptorId) FROM edfi.SexDescriptor)
WHERE NOT EXISTS (SELECT 1 FROM edfi.StudentEducationOrganizationAssociation
                  WHERE StudentUSI = @StudentUSI AND EducationOrganizationId = 255901107);

INSERT INTO edfi.StudentEducationOrganizationAssociationStudentIdentificationCode
    (StudentUSI, EducationOrganizationId, AssigningOrganizationIdentificationCode,
     StudentIdentificationSystemDescriptorId, IdentificationCode)
SELECT @StudentUSI, 255901107, N'255901107', d.DescriptorId, c.IdentificationCode
FROM (VALUES
    (N'uri://ed-fi.org/StudentIdentificationSystemDescriptor', N'SSN', N'ONEROSTER166-SSN'),
    (N'uri://ed-fi.org/StudentIdentificationSystemDescriptor', N'State', N'ONEROSTER166-STATE'),
    (N'uri://ed-fi.org/StudentIdentificationSystemDescriptor', N'District', N'ONEROSTER166-DISTRICT'),
    (N'uri://oneroster-test.org/StudentIdentificationSystemDescriptor', N'Badge', N'ONEROSTER166-BADGE')
) AS c(Namespace, CodeValue, IdentificationCode)
JOIN edfi.Descriptor d ON d.Namespace = c.Namespace AND d.CodeValue = c.CodeValue
WHERE NOT EXISTS (SELECT 1 FROM edfi.StudentEducationOrganizationAssociationStudentIdentificationCode x
                  WHERE x.StudentUSI = @StudentUSI AND x.EducationOrganizationId = 255901107
                      AND x.AssigningOrganizationIdentificationCode = N'255901107'
                      AND x.StudentIdentificationSystemDescriptorId = d.DescriptorId);

-- Staff member at the school, classified as a teacher so they have a OneRoster role.
INSERT INTO edfi.Staff (StaffUniqueId, FirstName, LastSurname)
SELECT N'ONEROSTER166-STAFF', N'Seeded', N'Staff'
WHERE NOT EXISTS (SELECT 1 FROM edfi.Staff WHERE StaffUniqueId = N'ONEROSTER166-STAFF');

DECLARE @StaffUSI INT = (SELECT StaffUSI FROM edfi.Staff WHERE StaffUniqueId = N'ONEROSTER166-STAFF');

INSERT INTO edfi.StaffSchoolAssociation (StaffUSI, SchoolId, ProgramAssignmentDescriptorId)
SELECT @StaffUSI, 255901107,
    (SELECT MIN(ProgramAssignmentDescriptorId) FROM edfi.ProgramAssignmentDescriptor)
WHERE NOT EXISTS (SELECT 1 FROM edfi.StaffSchoolAssociation
                  WHERE StaffUSI = @StaffUSI AND SchoolId = 255901107);

INSERT INTO edfi.StaffEducationOrganizationAssignmentAssociation
    (StaffUSI, EducationOrganizationId, StaffClassificationDescriptorId, BeginDate)
SELECT @StaffUSI, 255901107, d.DescriptorId, '2024-08-01'
FROM edfi.Descriptor d
WHERE d.Namespace = N'uri://ed-fi.org/StaffClassificationDescriptor' AND d.CodeValue = N'Teacher'
    AND NOT EXISTS (SELECT 1 FROM edfi.StaffEducationOrganizationAssignmentAssociation x
                    WHERE x.StaffUSI = @StaffUSI AND x.EducationOrganizationId = 255901107
                        AND x.StaffClassificationDescriptorId = d.DescriptorId AND x.BeginDate = '2024-08-01');

INSERT INTO edfi.StaffIdentificationCode
    (StaffUSI, StaffIdentificationSystemDescriptorId, IdentificationCode)
SELECT @StaffUSI, d.DescriptorId, c.IdentificationCode
FROM (VALUES
    (N'uri://ed-fi.org/StaffIdentificationSystemDescriptor', N'SSN', N'ONEROSTER166-SSN'),
    (N'uri://ed-fi.org/StaffIdentificationSystemDescriptor', N'Medicaid', N'ONEROSTER166-MEDICAID'),
    (N'uri://ed-fi.org/StaffIdentificationSystemDescriptor', N'State', N'ONEROSTER166-STATE'),
    (N'uri://ed-fi.org/StaffIdentificationSystemDescriptor', N'District', N'ONEROSTER166-DISTRICT'),
    (N'uri://oneroster-test.org/StaffIdentificationSystemDescriptor', N'Badge', N'ONEROSTER166-BADGE')
) AS c(Namespace, CodeValue, IdentificationCode)
JOIN edfi.Descriptor d ON d.Namespace = c.Namespace AND d.CodeValue = c.CodeValue
WHERE NOT EXISTS (SELECT 1 FROM edfi.StaffIdentificationCode x
                  WHERE x.StaffUSI = @StaffUSI
                      AND x.StaffIdentificationSystemDescriptorId = d.DescriptorId);

-- Fail loudly if a lookup above found nothing (a missing descriptor would otherwise just
-- insert fewer rows).
DECLARE @StudentCodes INT = (SELECT COUNT(*) FROM edfi.StudentEducationOrganizationAssociationStudentIdentificationCode WHERE StudentUSI = @StudentUSI);
DECLARE @StaffCodes INT = (SELECT COUNT(*) FROM edfi.StaffIdentificationCode WHERE StaffUSI = @StaffUSI);
IF @StudentCodes <> 4 OR @StaffCodes <> 5
BEGIN
    DECLARE @Message NVARCHAR(200) = CONCAT(
        N'Bruno seed: expected 4 student and 5 staff identification codes, found ',
        @StudentCodes, N' and ', @StaffCodes);
    THROW 50000, @Message, 1;
END;

-- Serve the new rows right away. @ForceRefresh: the bootstrap refreshed seconds ago, and
-- sp_refresh_all skips a run within 10 minutes of the last full refresh.
EXEC oneroster12.sp_refresh_all @ForceRefresh = 1;
