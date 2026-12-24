-- SPDX-License-Identifier: Apache-2.0
-- Licensed to 1EdTech Consortium, Inc. under one or more agreements.
-- 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
-- See the LICENSE and NOTICES files in the project root for more information.

-- Bruno-only test data for the userIds allowlist (ONEROSTER-163, ONEROSTER-166). Not part of
-- the shipped sample data or the deploy scripts. Safe to run more than once.
--
-- Adds one student and one staff member at school 255901107 (in LEA 255901, which the test
-- API clients are scoped to). Each gets identification codes from SSN, State, District and a
-- custom namespace with no descriptor mapping, plus a custom system mapped to both TRUE and
-- FALSE (hidden, since FALSE takes precedence); the staff member also gets Medicaid. Only State
-- and District are mapped to TRUE, so the tests in tests/oneroster/users expect userIds to
-- hold the unique ID, then District, then State.
--
-- DS 4.0: student identification codes belong to the student's
-- StudentEducationOrganizationAssociation with the school; staff codes are person-level.

-- Custom identification systems with no descriptor mapping.
insert into edfi.descriptor (namespace, codevalue, shortdescription, description, discriminator)
select v.namespace, 'Badge', 'Badge', 'Bruno test system with no OneRoster mapping', v.discriminator
from (values
    ('uri://oneroster-test.org/StudentIdentificationSystemDescriptor', 'edfi.StudentIdentificationSystemDescriptor'),
    ('uri://oneroster-test.org/StaffIdentificationSystemDescriptor', 'edfi.StaffIdentificationSystemDescriptor')
) as v(namespace, discriminator)
where not exists (
    select 1 from edfi.descriptor d where d.namespace = v.namespace and d.codevalue = 'Badge'
);

insert into edfi.studentidentificationsystemdescriptor (studentidentificationsystemdescriptorid)
select d.descriptorid from edfi.descriptor d
where d.namespace = 'uri://oneroster-test.org/StudentIdentificationSystemDescriptor' and d.codevalue = 'Badge'
on conflict do nothing;

insert into edfi.staffidentificationsystemdescriptor (staffidentificationsystemdescriptorid)
select d.descriptorid from edfi.descriptor d
where d.namespace = 'uri://oneroster-test.org/StaffIdentificationSystemDescriptor' and d.codevalue = 'Badge'
on conflict do nothing;

-- Custom identification systems mapped to both TRUE and FALSE. FALSE takes precedence, so their
-- codes must stay out of userIds.
insert into edfi.descriptor (namespace, codevalue, shortdescription, description, discriminator)
select v.namespace, 'Hidden', 'Hidden', 'Bruno test system mapped to both TRUE and FALSE', v.discriminator
from (values
    ('uri://oneroster-test.org/StudentIdentificationSystemDescriptor', 'edfi.StudentIdentificationSystemDescriptor'),
    ('uri://oneroster-test.org/StaffIdentificationSystemDescriptor', 'edfi.StaffIdentificationSystemDescriptor')
) as v(namespace, discriminator)
where not exists (
    select 1 from edfi.descriptor d where d.namespace = v.namespace and d.codevalue = 'Hidden'
);

insert into edfi.studentidentificationsystemdescriptor (studentidentificationsystemdescriptorid)
select d.descriptorid from edfi.descriptor d
where d.namespace = 'uri://oneroster-test.org/StudentIdentificationSystemDescriptor' and d.codevalue = 'Hidden'
on conflict do nothing;

insert into edfi.staffidentificationsystemdescriptor (staffidentificationsystemdescriptorid)
select d.descriptorid from edfi.descriptor d
where d.namespace = 'uri://oneroster-test.org/StaffIdentificationSystemDescriptor' and d.codevalue = 'Hidden'
on conflict do nothing;

insert into edfi.descriptormapping (namespace, value, mappednamespace, mappedvalue, discriminator)
select v.namespace, v.value, v.mappednamespace, v.mappedvalue, v.discriminator
from (values
    ('uri://oneroster-test.org/StudentIdentificationSystemDescriptor', 'Hidden', 'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'TRUE', 'edfi.StudentIdentificationSystemDescriptor'),
    ('uri://oneroster-test.org/StudentIdentificationSystemDescriptor', 'Hidden', 'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor'),
    ('uri://oneroster-test.org/StaffIdentificationSystemDescriptor', 'Hidden', 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'TRUE', 'edfi.StaffIdentificationSystemDescriptor'),
    ('uri://oneroster-test.org/StaffIdentificationSystemDescriptor', 'Hidden', 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor')
) as v(namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value
                    and m.mappednamespace = v.mappednamespace and m.mappedvalue = v.mappedvalue);

-- Student enrolled at the school.
insert into edfi.student (studentuniqueid, firstname, lastsurname, birthdate)
select 'ONEROSTER166-STUDENT', 'Seeded', 'Student', date '2010-01-01'
where not exists (select 1 from edfi.student where studentuniqueid = 'ONEROSTER166-STUDENT');

insert into edfi.studentschoolassociation (studentusi, schoolid, entrydate, entrygradeleveldescriptorid)
select s.studentusi, 255901107, date '2024-08-01',
    (select min(gradeleveldescriptorid) from edfi.gradeleveldescriptor)
from edfi.student s
where s.studentuniqueid = 'ONEROSTER166-STUDENT'
on conflict do nothing;

insert into edfi.studenteducationorganizationassociation (studentusi, educationorganizationid, sexdescriptorid)
select s.studentusi, 255901107,
    (select min(sexdescriptorid) from edfi.sexdescriptor)
from edfi.student s
where s.studentuniqueid = 'ONEROSTER166-STUDENT'
on conflict do nothing;

insert into edfi.studenteducationorganizationassociationstudentidentifica_c15030
    (studentusi, educationorganizationid, assigningorganizationidentificationcode,
     studentidentificationsystemdescriptorid, identificationcode)
select s.studentusi, 255901107, '255901107', d.descriptorid, c.identificationcode
from edfi.student s
cross join (values
    ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'SSN', 'ONEROSTER166-SSN'),
    ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'State', 'ONEROSTER166-STATE'),
    ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'District', 'ONEROSTER166-DISTRICT'),
    ('uri://oneroster-test.org/StudentIdentificationSystemDescriptor', 'Badge', 'ONEROSTER166-BADGE'),
    ('uri://oneroster-test.org/StudentIdentificationSystemDescriptor', 'Hidden', 'ONEROSTER166-HIDDEN')
) as c(namespace, codevalue, identificationcode)
join edfi.descriptor d on d.namespace = c.namespace and d.codevalue = c.codevalue
where s.studentuniqueid = 'ONEROSTER166-STUDENT'
on conflict do nothing;

-- Staff member at the school, classified as a teacher so they have a OneRoster role.
insert into edfi.staff (staffuniqueid, firstname, lastsurname)
select 'ONEROSTER166-STAFF', 'Seeded', 'Staff'
where not exists (select 1 from edfi.staff where staffuniqueid = 'ONEROSTER166-STAFF');

insert into edfi.staffschoolassociation (staffusi, schoolid, programassignmentdescriptorid)
select s.staffusi, 255901107,
    (select min(programassignmentdescriptorid) from edfi.programassignmentdescriptor)
from edfi.staff s
where s.staffuniqueid = 'ONEROSTER166-STAFF'
on conflict do nothing;

insert into edfi.staffeducationorganizationassignmentassociation
    (staffusi, educationorganizationid, staffclassificationdescriptorid, begindate)
select s.staffusi, 255901107, d.descriptorid, date '2024-08-01'
from edfi.staff s
join edfi.descriptor d
    on d.namespace = 'uri://ed-fi.org/StaffClassificationDescriptor' and d.codevalue = 'Teacher'
where s.staffuniqueid = 'ONEROSTER166-STAFF'
on conflict do nothing;

insert into edfi.staffidentificationcode
    (staffusi, staffidentificationsystemdescriptorid, identificationcode)
select s.staffusi, d.descriptorid, c.identificationcode
from edfi.staff s
cross join (values
    ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'SSN', 'ONEROSTER166-SSN'),
    ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Medicaid', 'ONEROSTER166-MEDICAID'),
    ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'State', 'ONEROSTER166-STATE'),
    ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'District', 'ONEROSTER166-DISTRICT'),
    ('uri://oneroster-test.org/StaffIdentificationSystemDescriptor', 'Badge', 'ONEROSTER166-BADGE'),
    ('uri://oneroster-test.org/StaffIdentificationSystemDescriptor', 'Hidden', 'ONEROSTER166-HIDDEN')
) as c(namespace, codevalue, identificationcode)
join edfi.descriptor d on d.namespace = c.namespace and d.codevalue = c.codevalue
where s.staffuniqueid = 'ONEROSTER166-STAFF'
on conflict do nothing;

-- Fail loudly if a lookup above found nothing (a missing descriptor would otherwise just
-- insert fewer rows).
do $$
declare
    student_codes int;
    staff_codes int;
begin
    select count(*) into student_codes
    from edfi.studenteducationorganizationassociationstudentidentifica_c15030 c join edfi.student s on s.studentusi = c.studentusi
    where s.studentuniqueid = 'ONEROSTER166-STUDENT';
    select count(*) into staff_codes
    from edfi.staffidentificationcode c join edfi.staff s on s.staffusi = c.staffusi
    where s.staffuniqueid = 'ONEROSTER166-STAFF';
    if student_codes <> 5 or staff_codes <> 6 then
        raise exception 'Bruno seed: expected 5 student and 6 staff identification codes, found % and %',
            student_codes, staff_codes;
    end if;
end $$;

-- Serve the new rows right away.
do $$
declare
    mv record;
begin
    for mv in select matviewname from pg_matviews where schemaname = 'oneroster12' loop
        execute format('refresh materialized view oneroster12.%I', mv.matviewname);
    end loop;
end $$;
