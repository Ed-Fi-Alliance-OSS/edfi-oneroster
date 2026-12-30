-- SPDX-License-Identifier: Apache-2.0
-- Licensed to 1EdTech Consortium, Inc. under one or more agreements.
-- 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
-- See the LICENSE and NOTICES files in the project root for more information.

drop index if exists oneroster12.users_sourcedid;
drop index if exists oneroster12.users_participantusi;
drop materialized view if exists oneroster12.users;
--
create materialized view if not exists oneroster12.users as
with student as (
    select * from edfi.student
),
student_school as (
    select * from edfi.studentSchoolAssociation
),
school as (
    select * from edfi.school
),
staff as (
    select * from edfi.staff
),
staff_school as (
    select * from edfi.staffschoolassociation
),
staff_edorg_assign as (
    select * from edfi.staffeducationorganizationassignmentassociation
),
-- OneRoster staff roles, highest first (ONEROSTER-168). When one step of the staff role
-- resolution finds several mapped classifications, the highest-ranked role wins. A role a
-- host maps that isn't listed ranks last, alphabetically. A role's sort key is its rank
-- digit followed by its name, so MIN over the keys picks the winner and still ignores
-- NULLs (unmapped classifications); substr(key, 2) turns the key back into the role.
role_rank as (
    select * from (values
        ('districtAdministrator', 1), ('principal', 2), ('siteAdministrator', 3),
        ('teacher', 4), ('counselor', 5), ('aide', 6)
    ) as r(role, rank)
),
student_ids as (
    select
        seoa_sid.studentusi,
        seoa_sid.educationOrganizationId,
        json_agg(
            json_build_object(
                'type', studentIDsystemDescriptor.codeValue,
                'identifier', identificationcode
            )
            order by studentIDsystemDescriptor.codeValue
        ) as ids
    from edfi.studentidentificationcode seoa_sid
        join edfi.descriptor studentIDsystemDescriptor
            on seoa_sid.studentIdentificationSystemDescriptorId=studentIDsystemDescriptor.descriptorId
        -- Only identification systems mapped to TRUE (see 02_descriptorMappings.sql).
        join edfi.descriptormapping mappedstudentidsystem
            on mappedstudentidsystem.value = studentIDsystemDescriptor.codevalue
            and mappedstudentidsystem.namespace = studentIDsystemDescriptor.namespace
            and mappedstudentidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor'
            and mappedstudentidsystem.mappedvalue = 'TRUE'
            -- FALSE takes precedence: a value mapped to both is hidden.
            and not exists (select 1 from edfi.descriptormapping hiddenstudentidsystem
                            where hiddenstudentidsystem.value = studentIDsystemDescriptor.codevalue
                              and hiddenstudentidsystem.namespace = studentIDsystemDescriptor.namespace
                              and hiddenstudentidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor'
                              and hiddenstudentidsystem.mappedvalue = 'FALSE')
    group by 1,2
),
-- DS 6.1: studenteducationorganizationassociationelectronicmail was renamed to
-- edfi.studentdirectoryelectronicmail; the key is unchanged.
student_email as (
    select x.*
    from (
        select
            seoa_et.*,
            emailtypedescriptor.codevalue = 'Home/Personal' as is_preferred,
            row_number() over(
                partition by studentusi
                order by (emailtypedescriptor.codevalue = 'Home/Personal') desc nulls last,
                         emailtypedescriptor.codevalue
            ) as seq
        from edfi.studentdirectoryelectronicmail as seoa_et
            join edfi.descriptor emailtypedescriptor
                on seoa_et.electronicMailTypeDescriptorId=emailtypedescriptor.descriptorid
        -- exclude do-not-publish addresses before ranking, so a suppressed preferred
        -- address falls through to the next publishable one instead of leaving no email
        where donotpublishindicator is null or not donotpublishindicator
    ) x
    where seq = 1
),
student_orgs as (
    select
        studentusi,
        school.localEducationAgencyId,
        school.schoolId,
        md5(school.schoolId::text) as sourcedid,
        student_school.primarySchool,
        student_school.entryDate
    from student_school
        join school
            on student_school.schoolId = school.schoolId
),
student_primary_org as (
    select studentusi, schoolid
    from (
        select
            studentusi,
            schoolid,
            row_number() over (
                partition by studentusi
                order by (case when primarySchool then 1 else 0 end) desc,
                         entryDate desc,
                         schoolid
            ) as seq
        from student_orgs
    ) ranked
    where seq = 1
),
student_orgs_agg as (
    select
        student_orgs.studentusi,
        json_agg(
            json_build_object(
                'roleType', case
                    when student_primary_org.schoolid is not null
                         and student_orgs.schoolid = student_primary_org.schoolid then 'primary'
                    else 'secondary'
                end,
                'role', 'student',
                'org', json_build_object(
                    'href', concat('/orgs/', student_orgs.sourcedid::text),
                    'sourcedId', student_orgs.sourcedid,
                    'type', 'org'
                )
            )
            -- deterministic order so the array matches the MSSQL artifact
            order by student_orgs.schoolid
        ) AS "roles"
    -- dedup to one row per (student, school): a re-enrollment at the same school
    -- must not duplicate that org in the roles array.
    from (select distinct studentusi, schoolid, sourcedid from student_orgs) student_orgs
        left join student_primary_org
            on student_orgs.studentusi = student_primary_org.studentusi
    group by student_orgs.studentusi
),
student_grade as (
    select x.*
    from (
        select
            studentusi,
            gradeleveldescriptor.codevalue as grade_level,
            row_number() over(
                -- partition by student alone (not student, schoolyear) so a
                -- student with enrolments in multiple years yields one user row
                partition by studentusi
                order by
                    entrydate desc,
                    exitwithdrawdate desc nulls first,
                    gradeleveldescriptor.codevalue desc
            ) as seq
        from student_school
            join edfi.descriptor gradeleveldescriptor
                on student_school.entrygradeleveldescriptorid=gradeleveldescriptor.descriptorid
    ) x
    where seq = 1
),
formatted_users_student as (
    select
        md5(
            case
                when student_orgs.schoolId is null then concat('STU-', student.studentUniqueId::text)
                else concat('STU-', student.studentUniqueId::text, '-', student_orgs.schoolId::text)
            end
          ) as "sourcedId",
            'active' as "status",
            student.lastmodifieddate as "dateLastModified",
        null::text as "userMasterIdentifier",
        case when student_email.electronicmailaddress is null then '' else student_email.electronicmailaddress end as "username",
        case when student_ids.ids is not null then
            jsonb_insert(
                student_ids.ids::jsonb,
                '{0}',
                json_build_object(
                    'type', 'studentUniqueId',
                    'identifier', student.studentUniqueId
                )::jsonb
            )::json
        else
            json_build_array(json_build_object(
                'type', 'studentUniqueId',
                'identifier', student.studentUniqueId
            ))
        end as "userIds",
        'true' as "enabledUser",
        student.firstname as "givenName",
        student.lastsurname as "familyName",
        student.middlename as "middleName",
        student.preferredfirstname as "preferredFirstName",
        null::text as "preferredMiddleName",
        student.preferredlastsurname as "preferredLastName",
        null::text as "pronouns",
        'student' as "role",
        student_orgs_agg.roles AS "roles",
        null as "userProfiles",
        student.studentuniqueid as "identifier",
            student_orgs.schoolId as "educationOrganizationId",
        student.studentusi as "participantUSI",
        student_email.electronicmailaddress as "email",
        null::text as "sms",
        null::text as "phone",
        null::json as "agents",
        json_build_array(student_grade.grade_level) as "grades",
        null::text as "password",
        json_build_object(
            'edfi', json_build_object(
                'resource', 'students',
                'naturalKey', json_build_object(
                    'studentUniqueId', student.studentuniqueid
                ),
                'educationOrganizationId', student_orgs.schoolId
            )
        ) AS metadata
    from student
    left join student_grade
        on student.studentusi = student_grade.studentusi
    left join student_orgs_agg
        on student.studentusi = student_orgs_agg.studentusi
    -- dedupe to one row per (student, school): a student with multiple
    -- associations to the same school (e.g. re-enrollments) must not
    -- duplicate the school-keyed user sourcedId. Inner join: OneRoster requires a role,
    -- which comes from a school, so students with no school association are left out.
    join (select distinct studentusi, schoolid from student_orgs) student_orgs
        on student.studentusi = student_orgs.studentusi
    left join student_ids
        on student.studentusi = student_ids.studentusi
        and student_ids.educationOrganizationId = student_orgs.schoolId
    left join student_email
        on student.studentusi = student_email.studentusi
),
teaching_staff as (
    select distinct staffusi, schoolid
    from edfi.staffsectionassociation
),
lea_staff_classification as (
    select
        staff_school.*,
        mappedstaffclassificationdescriptor.mappedvalue as lea_staff_classification
    from staff_school
        join school
            on staff_school.schoolid = school.schoolid
        left join edfi.localeducationagency
            on school.localeducationagencyid=localeducationagency.localeducationagencyid
        left join staff_edorg_assign
            on staff_school.staffusi = staff_edorg_assign.staffusi
            and localeducationagency.localeducationagencyid  = staff_edorg_assign.educationorganizationid
        left join edfi.descriptor staffclassificationdescriptor
            on staff_edorg_assign.staffclassificationdescriptorid=staffclassificationdescriptor.descriptorid
        left join edfi.descriptormapping mappedstaffclassificationdescriptor
            on mappedstaffclassificationdescriptor.value=staffclassificationdescriptor.codevalue
                and mappedstaffclassificationdescriptor.namespace=staffclassificationdescriptor.namespace
                and mappedstaffclassificationdescriptor.mappednamespace='uri://1edtech.org/oneroster12/StaffClassificationDescriptor'
    where localeducationagency.localeducationagencyid is not null
        and staffclassificationdescriptor.codeValue is not null
),
staff_school_with_classification as (
    select
        staff_school.*,
        coalesce(mappedschoolstaffclassificationdescriptor.mappedvalue,
                 mappedleastaffclassificationdescriptor.mappedvalue) as staff_classification,
        -- the school- and LEA-level mappings, kept apart so staff_school_role can prefer any
        -- mapped school assignment over the LEA one (staff_classification merges them per row)
        mappedschoolstaffclassificationdescriptor.mappedvalue as school_classification,
        mappedleastaffclassificationdescriptor.mappedvalue as lea_classification,
        -- sort keys for picking the highest-ranked role (see role_rank)
        coalesce(school_rank.rank, 7)::text || mappedschoolstaffclassificationdescriptor.mappedvalue as school_role_key,
        coalesce(lea_rank.rank, 7)::text || mappedleastaffclassificationdescriptor.mappedvalue as lea_role_key
    from staff_school
        join school
            on staff_school.schoolid=school.schoolid
        left join staff_edorg_assign school_assign
            on staff_school.staffusi = school_assign.staffusi
            and staff_school.schoolid = school_assign.educationorganizationid
        left join staff_edorg_assign lea_assign
            on staff_school.staffusi = lea_assign.staffusi
            and school.localeducationagencyid = lea_assign.educationorganizationid
        left join edfi.descriptor schoolstaffclassificationdescriptor
            on school_assign.staffclassificationdescriptorid=schoolstaffclassificationdescriptor.descriptorid
        left join edfi.descriptormapping mappedschoolstaffclassificationdescriptor
            on mappedschoolstaffclassificationdescriptor.value=schoolstaffclassificationdescriptor.codevalue
                and mappedschoolstaffclassificationdescriptor.namespace=schoolstaffclassificationdescriptor.namespace
                and mappedschoolstaffclassificationdescriptor.mappednamespace='uri://1edtech.org/oneroster12/StaffClassificationDescriptor'
        left join edfi.descriptor leastaffclassificationdescriptor
            on lea_assign.staffclassificationdescriptorid=leastaffclassificationdescriptor.descriptorid
        left join edfi.descriptormapping mappedleastaffclassificationdescriptor
            on mappedleastaffclassificationdescriptor.value=leastaffclassificationdescriptor.codevalue
                and mappedleastaffclassificationdescriptor.namespace=leastaffclassificationdescriptor.namespace
                and mappedleastaffclassificationdescriptor.mappednamespace='uri://1edtech.org/oneroster12/StaffClassificationDescriptor'
        left join role_rank school_rank
            on school_rank.role = mappedschoolstaffclassificationdescriptor.mappedvalue
        left join role_rank lea_rank
            on lea_rank.role = mappedleastaffclassificationdescriptor.mappedvalue
    where school.schoolid is not null
),
-- The staff member's overall role (one per staff): the last fallback for a school that
-- resolves no role of its own (staff_school_role). Ranks the staff member's classifications
-- across all their schools, counting an unmapped (null) one as 'teacher' when they teach any
-- section; if several, the highest-ranked wins (role_rank).
staff_role as (
    select x.*
    from (
        select
            staff_school.staffusi,
            coalesce(staff_school.staff_classification, 'teacher') as staff_classification,
            row_number() over(
                partition by staff_school.staffusi
                order by coalesce(overall_rank.rank, 7), coalesce(staff_school.staff_classification, 'teacher')
            ) as seq
        from staff_school_with_classification as staff_school
            left join role_rank overall_rank
                on overall_rank.role = coalesce(staff_school.staff_classification, 'teacher')
        -- either has a staff_classification, or teaches a section (at any school)
        where staff_school.staff_classification is not null
            or exists (select 1 from teaching_staff where teaching_staff.staffusi = staff_school.staffusi)
    ) x
    where seq = 1
),
-- One role per (staff, school), so a staff member classified differently at two schools
-- carries each school's own role on that school's user row and roles entry. Resolved per
-- school as:
--   1. the school's mapped classification from its school-level assignments; several
--      resolve to the highest-ranked (role_rank), and an unmapped assignment never
--      displaces a mapped one;
--   2. else the mapped classification of the assignment to the school's LEA. Resolved apart
--      from step 1 so an LEA role (e.g. districtAdministrator) never outranks a mapped school
--      role just because it ranks higher;
--   3. else 'teacher' when the staff member teaches a section at that school;
--   4. else the staff member's overall role (staff_role), so a school with no classification
--      of its own keeps the role it had before roles were per school.
staff_school_role as (
    select
        per_school.staffusi,
        per_school.schoolid,
        coalesce(per_school.school_role, staff_role.staff_classification) as staff_classification
    from (
        select
            ssc.staffusi,
            ssc.schoolid,
            coalesce(
                substr(min(ssc.school_role_key), 2),
                substr(min(ssc.lea_role_key), 2),
                case when max(teaching_staff.staffusi) is not null then 'teacher' end
            ) as school_role
        from staff_school_with_classification ssc
            left join teaching_staff
                on ssc.staffusi = teaching_staff.staffusi
                and ssc.schoolid = teaching_staff.schoolid
        group by ssc.staffusi, ssc.schoolid
    ) per_school
        left join staff_role
            on per_school.staffusi = staff_role.staffusi
),
-- DS 6.1: staffidentificationcode gained educationorganizationid in its PK, so the same
-- identifier can be recorded at several organizations. Aggregating by staffusi alone would
-- repeat it once per organization in the userIds array. This mirrors student_ids above,
-- which has always been organization-scoped.
staff_ids_base as (
    select
        staffidentificationcode.staffusi,
        staffidentificationcode.educationorganizationid,
        staffIDsystemDescriptor.codeValue as code_value,
        staffidentificationcode.identificationcode
    from edfi.staffidentificationcode
        join edfi.descriptor staffIDsystemDescriptor
            on staffidentificationcode.staffIdentificationSystemDescriptorId=staffIDsystemDescriptor.descriptorId
        -- Only identification systems mapped to TRUE (see 02_descriptorMappings.sql).
        join edfi.descriptormapping mappedstaffidsystem
            on mappedstaffidsystem.value = staffIDsystemDescriptor.codevalue
            and mappedstaffidsystem.namespace = staffIDsystemDescriptor.namespace
            and mappedstaffidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor'
            and mappedstaffidsystem.mappedvalue = 'TRUE'
            -- FALSE takes precedence: a value mapped to both is hidden.
            and not exists (select 1 from edfi.descriptormapping hiddenstaffidsystem
                            where hiddenstaffidsystem.value = staffIDsystemDescriptor.codevalue
                              and hiddenstaffidsystem.namespace = staffIDsystemDescriptor.namespace
                              and hiddenstaffidsystem.mappednamespace = 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor'
                              and hiddenstaffidsystem.mappedvalue = 'FALSE')
),
staff_ids as (
    select
        staffusi,
        educationorganizationid,
        json_agg(
            json_build_object('type', code_value, 'identifier', identificationcode)
            order by code_value
        ) as ids
    from staff_ids_base
    group by 1,2
    union all
    -- Person-level fallback row, keyed with a null organization, for user rows whose org
    -- (school, or district for staff with no school) has no identifiers of its own: the
    -- codes recorded at any organization are used instead. Org-keyed joins never match it,
    -- and the inner distinct keeps an identifier recorded at several organizations from
    -- repeating.
    select
        staffusi,
        null::bigint as educationorganizationid,
        json_agg(
            json_build_object('type', code_value, 'identifier', identificationcode)
            order by code_value
        ) as ids
    from (select distinct staffusi, code_value, identificationcode from staff_ids_base) deduped
    group by 1
),
-- Staff with no school association get their role from their assignment to a district
-- (LEA), with that district as their org: one row per district whose classification maps.
-- Several mapped classifications at one district resolve to the highest-ranked role.
district_staff_role as (
    select
        staffusi,
        localeducationagencyid,
        substr(min(role_key), 2) as staff_classification,
        max(createdate) as createdate
    from (
        select
            lea_assign.staffusi,
            localeducationagency.localeducationagencyid,
            lea_assign.createdate,
            coalesce(district_rank.rank, 7)::text || mappeddistrictstaffclassificationdescriptor.mappedvalue as role_key
        from staff_edorg_assign lea_assign
            join edfi.localeducationagency
                on lea_assign.educationorganizationid = localeducationagency.localeducationagencyid
            join edfi.descriptor districtstaffclassificationdescriptor
                on lea_assign.staffclassificationdescriptorid = districtstaffclassificationdescriptor.descriptorid
            join edfi.descriptormapping mappeddistrictstaffclassificationdescriptor
                on mappeddistrictstaffclassificationdescriptor.value = districtstaffclassificationdescriptor.codevalue
                and mappeddistrictstaffclassificationdescriptor.namespace = districtstaffclassificationdescriptor.namespace
                and mappeddistrictstaffclassificationdescriptor.mappednamespace = 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor'
            left join role_rank district_rank
                on district_rank.role = mappeddistrictstaffclassificationdescriptor.mappedvalue
        where not exists (select 1 from staff_school where staff_school.staffusi = lea_assign.staffusi)
    ) district_assignments
    group by staffusi, localeducationagencyid
),
-- One row per staff assignment to an org: their schools (with each school's role) and, for
-- staff with no school, their districts. orgid is a school or a district (LEA) ID.
staff_orgs as (
    select
        ssc.staffusi,
        ssc.schoolid as orgid,
        ssr.staff_classification,
        ssc.createdate
    from staff_school_with_classification ssc
        join staff_school_role ssr
            on ssc.staffusi = ssr.staffusi
            and ssc.schoolid = ssr.schoolid
    union all
    select
        staffusi,
        localeducationagencyid as orgid,
        staff_classification,
        createdate
    from district_staff_role
),
staff_primary_org as (
    select staffusi, orgid
    from (
        select
            staffusi,
            orgid,
            row_number() over (
                partition by staffusi
                order by createdate desc, orgid
            ) as seq
        from staff_orgs
    ) ranked
    where seq = 1
),
staff_orgs_agg as (
    select
        so.staffusi,
        json_agg(
            -- json_strip_nulls omits a null "role" key, as MSSQL does
            json_strip_nulls(json_build_object(
                'roleType', case when spo.orgid is not null and so.orgid = spo.orgid then 'primary' else 'secondary' end,
                'role', so.staff_classification,
                'org', json_build_object(
                    'href', concat('/orgs/', md5(so.orgid::text)),
                    'sourcedId', md5(so.orgid::text),
                    'type', 'org'
                )
            ))
            -- deterministic order so the array matches the MSSQL artifact
            order by so.orgid
        ) AS "roles"
    -- One row per (staff, org), preferring a mapped classification over an unmapped
    -- (null) one, so multiple assignments to the same school neither duplicate that org in
    -- the roles array nor emit "role": null, which is not a valid OneRoster role object.
    from (
        select distinct on (staffusi, orgid) staffusi, orgid, staff_classification
        from staff_orgs
        order by staffusi, orgid, staff_classification nulls last
    ) so
        left join staff_primary_org spo
            on so.staffusi = spo.staffusi
    group by so.staffusi
),
-- DS 6.1: staffelectronicmail (person-level) and staffeducationorganizationcontactassociation
-- (org-level) were both replaced by edfi.staffdirectoryelectronicmail, which carries
-- educationorganizationid in its key. The two-source union they required collapses to a
-- single select, and donotpublishindicator is now a real column on every row rather than a
-- null placeholder needed to line the union up.
staff_emails as (
    select
        sde.staffusi,
        sde.educationorganizationid,
        sde.donotpublishindicator,
        electronicMailTypeDescriptor.codeValue as email_type,
        sde.electronicmailaddress as email_address,
        sde.electronicmailaddress ~ '^[a-zA-Z0-9_.-]+[+]?[a-zA-Z0-9.-]*@[a-zA-Z0-9.-]+[.][a-zA-Z0-9]{2,9}$' as is_valid_email
    from edfi.staffdirectoryelectronicmail sde
        join edfi.descriptor electronicMailTypeDescriptor
            on sde.electronicMailTypeDescriptorId = electronicMailTypeDescriptor.descriptorId
    -- exclude do-not-publish addresses before ranking, so a suppressed preferred
    -- address falls through to the next publishable one instead of leaving no email
    where sde.electronicmailaddress is not null
      and (sde.donotpublishindicator is null or not sde.donotpublishindicator)
),
-- Staff user rows are emitted per (staff, org), so the preferred address is resolved per
-- organization and joined on the row's org below. Partitioning by staffusi alone would stamp
-- one school's address onto every school row for that staff member.
--
-- The second branch adds a person-level fallback row keyed with a null organization, for
-- user rows whose org (school, or district for staff with no school) has no address of its
-- own. Org-keyed joins never match it.
choose_email as (
    select
        staffusi,
        educationorganizationid,
        email_address
    from (
        select
            *,
            row_number() over(
                partition by staffusi, educationorganizationid
                order by (email_type = 'Work') desc nulls last, email_type, email_address
            ) as seq
        from staff_emails
    ) x
    where seq = 1
    union all
    select
        staffusi,
        null::bigint as educationorganizationid,
        email_address
    from (
        select
            *,
            row_number() over(
                partition by staffusi
                order by (email_type = 'Work') desc nulls last, email_type, email_address
            ) as seq
        from staff_emails
    ) y
    where seq = 1
),
formatted_users_staff as (
    select
        md5(
            case
                when so.orgid is null then concat('STA-', staffUniqueId::text)
                else concat('STA-', staffUniqueId::text, '-', so.orgid::text)
            end
        ) as "sourcedId",
        'active' as "status",
        lastmodifieddate as "dateLastModified",
        null::text as "userMasterIdentifier",
        case when coalesce(choose_email.email_address, choose_email_any.email_address) is null then ''
             else coalesce(choose_email.email_address, choose_email_any.email_address) end as "username",
        -- jsonb_insert is strict: a null ids array would yield a null userIds, dropping even
        -- the mandatory staffUniqueId. Guarded the same way as the student path above.
        case when coalesce(staff_ids.ids, staff_ids_any.ids) is not null then
            jsonb_insert(
                coalesce(staff_ids.ids, staff_ids_any.ids)::jsonb,
                '{0}',
                json_build_object(
                    'type', 'staffUniqueId',
                    'identifier', staff.staffUniqueId
                )::jsonb
            )::json
        else
            json_build_array(json_build_object(
                'type', 'staffUniqueId',
                'identifier', staff.staffUniqueId
            ))
        end as "userIds",
        'true' as "enabledUser",
        staff.firstname as "givenName",
        staff.lastsurname as "familyName",
        staff.middlename as "middleName",
        staff.preferredfirstname as "preferredFirstName",
        null::text as "preferredMiddleName",
        staff.preferredlastsurname as "preferredLastName",
        null::text as "pronouns",
        so.staff_classification as "role",
        staff_orgs_agg.roles AS "roles",
        null::text as "userProfiles",
        staff.staffUniqueId as "identifier",
        so.orgid as "educationOrganizationId",
        staff.staffusi as "participantUSI",
        coalesce(choose_email.email_address, choose_email_any.email_address) as "email",
        null::text as "sms",
        null::text as "phone",
        null::json as "agents",
        null::json as "grades",
        null::text as "password",
        json_build_object(
            'edfi', json_build_object(
                'resource', 'staffs',
                'naturalKey', json_build_object(
                    'staffUniqueId', staffUniqueId
                ),
                'staffClassification', so.staff_classification,
                'educationOrganizationId', so.orgid
            )
        ) AS metadata
    from staff
        -- one row per org (school, or district for staff with no school), with that org's role
        join (select distinct staffusi, orgid, staff_classification from staff_orgs) so
            on staff.staffusi = so.staffusi
        -- staff_ids and choose_email are each joined twice: once on the row's own org,
        -- and once on the person-level fallback row (educationorganizationid null). The
        -- coalesce in the select list prefers the org's own value and falls back to the
        -- person-wide one when the org has none -- covering staff whose email or
        -- identifiers are recorded only at another organization (e.g. the LEA or SEA).
        -- Without the fallback those staff would lose their email, username and
        -- identifiers on every row.
        left join staff_ids
            on staff.staffusi = staff_ids.staffusi
            and staff_ids.educationorganizationid = so.orgid
        left join staff_ids staff_ids_any
            on staff.staffusi = staff_ids_any.staffusi
            and staff_ids_any.educationorganizationid is null
        left join staff_orgs_agg
            on staff.staffusi = staff_orgs_agg.staffusi
        left join choose_email
            on staff.staffusi = choose_email.staffusi
            and choose_email.educationorganizationid = so.orgid
        left join choose_email choose_email_any
            on staff.staffusi = choose_email_any.staffusi
            and choose_email_any.educationorganizationid is null
    -- OneRoster requires a role. Leave out staff rows with none: no mapped classification and
    -- no section anywhere. Staff with no school and no mapped district role have no row at all.
    where so.staff_classification is not null
),
-- dedup to one row per (contact, school) first, so a contact linked to a student with
-- multiple enrollments (or to two students at the same school) does not fan out or
-- duplicate the org in the parent's roles.
contact_orgs as (
    select
        contactusi,
        schoolid,
        row_number() over (
            partition by contactusi
            order by max_entrydate desc, schoolid
        ) as seq
    from (
        select sca.contactusi, s.schoolid, max(ssa.entrydate) as max_entrydate
        from edfi.studentcontactassociation sca
        join edfi.studentschoolassociation ssa on sca.studentusi = ssa.studentusi
        join edfi.school s on ssa.schoolid = s.schoolid
        group by sca.contactusi, s.schoolid
    ) distinct_contact_school
),
contact_primary_org as (
    select contactusi, schoolId
    from contact_orgs
    where seq = 1
),
parent_roles as (
    select
        contactusi,
        json_agg(
            json_build_object(
                'roleType', 'primary',
                'role', 'parent',
                'org', json_build_object(
                    'href', concat('/orgs/', md5(schoolid::text)),
                    'sourcedId', md5(schoolid::text),
                    'type', 'org'
                )
            )
            -- deterministic order so the array matches the MSSQL artifact
            order by schoolid
        ) as roles
    from contact_orgs
    group by contactusi
),
parent_emails as (
    select contactusi, electronicmailaddress
    from (
        select
            ce.contactusi,
            ce.electronicmailaddress,
            row_number() over (
                partition by ce.contactusi
                order by ce.electronicmailaddress
            ) as seq
        from edfi.contactelectronicmail ce
        where primaryemailaddressindicator and not donotpublishindicator
    ) ranked
    where seq = 1
),
formatted_users_parents as (
    select
        md5(
            case
                when cpo.schoolid is null then concat('PAR-', contactUniqueId::text)
                else concat('PAR-', contactUniqueId::text, '-', cpo.schoolid::text)
            end
        ) as "sourcedId",
        'active' as "status",
        contact.lastmodifieddate as "dateLastModified",
        null::text as "userMasterIdentifier",
        case when parent_emails.electronicmailaddress is null then '' else parent_emails.electronicmailaddress end as "username",
        json_build_array(json_build_object(
            'type', 'contactUniqueId',
            'identifier', contact.contactUniqueId
        )) as "userIds",
        'true' as "enabledUser",
        contact.firstname as "givenName",
        contact.lastsurname as "familyName",
        contact.middlename as "middleName",
        contact.preferredfirstname as "preferredFirstName",
        null::text as "preferredMiddleName",
        contact.preferredlastsurname as "preferredLastName",
        null::text as "pronouns",
        'parent' as "role",
        parent_roles.roles AS "roles",
        null::text as "userProfiles",
        contact.contactUniqueId as "identifier",
        cpo.schoolId as "educationOrganizationId",
        contact.contactusi as "participantUSI",
        parent_emails.electronicmailaddress as "email",
        null::text as "sms",
        null::text as "phone",
        null::json as "agents",
        null::json as "grades",
        null::text as "password",
        json_build_object(
            'edfi', json_build_object(
                'resource', 'contacts',
                'naturalKey', json_build_object(
                    'contactUniqueId', contactUniqueId
                ),
                'educationOrganizationId', cpo.schoolId
            )
        ) AS metadata
    from edfi.contact
        left join parent_emails
            on contact.contactusi = parent_emails.contactusi
        left join parent_roles
            on contact.contactusi = parent_roles.contactusi
        -- inner join: contacts with no student at any school have no role, so they are left out
        join contact_primary_org cpo
            on contact.contactusi = cpo.contactusi
)
select * from formatted_users_student
union all
select * from formatted_users_staff
union all
select * from formatted_users_parents;

create index if not exists users_sourcedid ON oneroster12.users ("sourcedId");
create index if not exists users_participantusi ON oneroster12.users ("participantUSI");
