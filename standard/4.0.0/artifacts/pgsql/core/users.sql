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
    from edfi.studenteducationorganizationassociationstudentidentifica_c15030 seoa_sid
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
student_email as (
	select x.*
	from (
		select
	        seoa_et.*,
	        emailtypedescriptor.codevalue = 'Home/Personal' as is_preferred,
	        row_number() over(
	        	partition by studentusi
	        	order by (emailtypedescriptor.codevalue = 'Home/Personal') desc nulls last, emailtypedescriptor.codevalue
        	) as seq
	    from edfi.studenteducationorganizationassociationelectronicmail as seoa_et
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
student_edorg as (
    select
        studentusi,
        educationOrganizationId,
        max(lastModifiedDate) as edorg_lmdate
    from edfi.studentEducationOrganizationAssociation
    group by 1,2
),
student_orgs_agg as (
    select
        student_orgs.studentusi,
        json_agg(
			json_build_object(
                'roleType', case
	            		when student_primary_org.schoolid is not null and student_orgs.schoolid = student_primary_org.schoolid then 'primary'
	            		else 'secondary'
	            	end,
                'role', 'student',
                'org', json_build_object(
                    'href', concat('/orgs/', student_orgs.sourcedid::text),
                    'sourcedId', student_orgs.sourcedid,
                    'type', 'org'
                )
		)
	) AS "roles"
    -- dedup to one row per (student, school): a re-enrollment at the same school
    -- must not duplicate that org in the roles array.
    from (select distinct studentusi, schoolid, sourcedid from student_orgs) student_orgs
        left join student_primary_org
            on student_orgs.studentusi = student_primary_org.studentusi
    group by student_orgs.studentusi
),
student_keys as (
    select
        studentusi,
    	studentuniqueid,
        md5(concat('STU-', studentUniqueId::text)) as sourced_id, -- unique ID constructed from natural key of Ed-Fi Students
        studentUniqueId::text as natural_key
    from student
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
                    -- latest entry date
                    entrydate desc,
                    -- tie break on longer
                    exitwithdrawdate desc nulls first,
                    -- tie break on grade level reverse alpha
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
        case
            when student_orgs.schoolId is not null then
                md5(concat('STU-', student.studentUniqueId::text, '-', student_orgs.schoolId::text))
            else
                student_keys.sourced_id
        end as "sourcedId",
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
        null::text as "preferredFirstName",  -- DS4 doesn't have preferredfirstname column
        null::text as "preferredMiddleName",
        null::text as "preferredLastName",  -- DS4 doesn't have preferredlastsurname column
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
        json_build_array(student_grade.grade_level) as "grades", -- TODO: xwalk to OR grade levels?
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
    left join student_keys
        on student.studentusi = student_keys.studentusi
    left join student_grade
        on student.studentusi = student_grade.studentusi
    left join student_orgs_agg
        on student.studentusi = student_orgs_agg.studentusi
    -- dedupe to one row per (student, school): a student with multiple
    -- associations to the same school (e.g. re-enrollments) must not
    -- duplicate the school-keyed user sourcedId.
    left join (select distinct studentusi, schoolid from student_orgs) student_orgs
        on student.studentusi = student_orgs.studentusi
    left join student_ids
        on student.studentusi = student_ids.studentusi
        and student_ids.educationOrganizationId = student_orgs.schoolId
    left join student_email
        on student.studentusi = student_email.studentusi
    --left join grade_level_xwalk
    --    on student.grade_level = grade_level_xwalk.edfi_grade_level
),
-- find staff who teach sections this year, regardless of classification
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
        mappedleastaffclassificationdescriptor.mappedvalue as lea_classification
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
    where school.schoolid is not null
),
-- The staff member's overall role (one per staff): the last fallback for a school that
-- resolves no role of its own (staff_school_role). Ranks the staff member's classifications
-- across all their schools, counting an unmapped (null) one as 'teacher' when they teach any
-- section; if several, the lowest-sorting wins (prefers admin over teacher).
staff_role as (
    select x.*
    from (
        select
            staff_school.staffusi,
            coalesce(staff_school.staff_classification, 'teacher') as staff_classification,
            row_number() over(partition by staff_school.staffusi order by staff_classification) as seq
        from staff_school_with_classification as staff_school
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
--      resolve to the alphabetically lowest (MIN), and MIN ignores NULLs, so an
--      unmapped assignment never displaces a mapped one;
--   2. else the mapped classification of the assignment to the school's LEA. Resolved apart
--      from step 1 so an LEA role (e.g. districtAdministrator) never outranks a mapped school
--      role just because it sorts lower;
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
                min(ssc.school_classification),
                min(ssc.lea_classification),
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
staff_ids as (
    select
        staffusi,
        json_agg(
            json_build_object(
                'type', staffIDsystemDescriptor.codeValue,
                'identifier', identificationcode
            )
			order by staffIDsystemDescriptor.codeValue
        ) as ids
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
    group by 1
),
-- splitting this into two models to support customizable org guids
staff_orgs as (
    select
        ssc.staffusi,
        ssc.schoolid,
        ssr.staff_classification,
        ssc.createdate
    from staff_school_with_classification ssc
        join staff_school_role ssr
            on ssc.staffusi = ssr.staffusi
            and ssc.schoolid = ssr.schoolid
),
staff_primary_org as (
    select staffusi, schoolid
    from (
        select
            staffusi,
            schoolid,
            row_number() over(
                partition by staffusi
                order by createdate desc, schoolid
            ) as seq
        from staff_orgs
    ) ranked
    where seq = 1
),
staff_orgs_agg as (
    select
        staff_orgs.staffusi,
        json_agg(
			-- json_strip_nulls omits a null "role" key, as MSSQL does
			json_strip_nulls(json_build_object(
                'roleType', case
	            		when staff_primary_org.schoolid is not null and staff_orgs.schoolid = staff_primary_org.schoolid then 'primary'
	            		else 'secondary'
	            	end,
                'role', staff_classification,
                'org', json_build_object(
                    'href', concat('/orgs/', md5(staff_orgs.schoolid::text)),
                    'sourcedId', md5(staff_orgs.schoolid::text),
                    'type', 'org'
                )
		))
	) AS "roles"
    -- dedup to one row per (staff, school, classification): multiple associations to
    -- the same school must not duplicate that org in the roles array.
    from (select distinct staffusi, schoolid, staff_classification from staff_orgs) staff_orgs
        left join staff_primary_org
            on staff_orgs.staffusi = staff_primary_org.staffusi
    group by staff_orgs.staffusi
),
staff_email as (
    select
        staffusi,
        null::int as educationorganizationid,
        donotpublishindicator,
        electronicMailTypeDescriptor.codeValue as email_type,
        electronicmailaddress as email_address
    from edfi.staffelectronicmail
		join edfi.descriptor electronicMailTypeDescriptor
            on staffelectronicmail.electronicMailTypeDescriptorId=electronicMailTypeDescriptor.descriptorId
),
staff_edorg_email as (
    select
        seoca.staffusi,
        seoca.educationorganizationid,
        null::boolean as donotpublishindicator,
        seoca.contacttitle as email_type,
        seoca.electronicmailaddress as email_address
    from edfi.staffeducationorganizationcontactassociation as seoca
        -- use staffs join to filter to the last observed school_year for a given staff contact record
        join staff
            on seoca.staffusi = staff.staffusi
),
stacked_emails as (
    select * from staff_email
    union all
    select * from staff_edorg_email
),
staff_emails as (
    select
        *,
        -- allow dots, hyphens, and underscores in email (and optionally plus-addressing)
        -- but don't allow apostrophes, spaces, other characters
        -- allow final URL component to be between 2 and 9 characters
        email_address ~ '^[a-zA-Z0-9_.-]+[+]?[a-zA-Z0-9.-]*@[a-zA-Z0-9.-]+[.][a-zA-Z0-9]{2,9}$' as is_valid_email
    from stacked_emails
),
choose_email as (
    select x.*
	from (
		select
	        *,
	        email_type = 'Work' as is_preferred,
	        row_number() over(
	        	partition by staffusi
	        	order by (email_type = 'Work') desc nulls last, email_type
        	) as seq
	    from staff_emails
  	    -- exclude do-not-publish addresses before ranking, so a suppressed preferred
  	    -- address falls through to the next publishable one instead of leaving no email
  	    where donotpublishindicator is null or not donotpublishindicator
  	) x
    where seq = 1
),
formatted_users_staff as (
    select
        md5(
            case
                when so.schoolid is null then concat('STA-', staffUniqueId::text)
                else concat('STA-', staffUniqueId::text, '-', so.schoolid::text)
            end
        ) as "sourcedId",
        'active' as "status",
        lastmodifieddate as "dateLastModified",
        null::text as "userMasterIdentifier",
        case when choose_email.email_address is null then '' else choose_email.email_address end as "username",
        -- jsonb_insert is strict: a null ids array (staff with no identification codes) would
        -- yield a null userIds, dropping even the required staffUniqueId. Guarded like students.
        case when staff_ids.ids is not null then
            jsonb_insert(
                staff_ids.ids::jsonb,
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
        null::text as "preferredFirstName",  -- DS4 doesn't have preferredfirstname column
        null::text as "preferredMiddleName",
        null::text as "preferredLastName",  -- DS4 doesn't have preferredlastsurname column
        null::text as "pronouns",
        staff_school_role.staff_classification as "role",
        staff_orgs_agg.roles AS "roles",
        null::text as "userProfiles",
        staff.staffUniqueId as "identifier",
        so.schoolid as "educationOrganizationId",
        staff.staffusi as "participantUSI",
        choose_email.email_address as "email",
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
                'staffClassification', staff_school_role.staff_classification,
                'educationOrganizationId', so.schoolid
            )
        ) AS metadata
    from staff
        left join staff_ids
            on staff.staffusi = staff_ids.staffusi
        left join staff_orgs_agg
            on staff.staffusi = staff_orgs_agg.staffusi
        left join choose_email
            on staff.staffusi = choose_email.staffusi
        left join (select distinct staffusi, schoolid from staff_orgs) so
            on staff.staffusi = so.staffusi
        -- the role of this row's own school (null for a staff member with no school)
        left join staff_school_role
            on staff.staffusi = staff_school_role.staffusi
            and so.schoolid = staff_school_role.schoolid
),
parent_emails as (
    select x.parentusi, x.electronicmailaddress
    from (
        select
            parentusi,
            electronicmailaddress,
            row_number() over (
                partition by parentusi
                order by electronicmailaddress
            ) as seq
        from edfi.parentelectronicmail
        where primaryemailaddressindicator and not donotpublishindicator
    ) x
    where seq = 1
),
-- dedup to one row per (parent, school) first, so a parent linked to a student with
-- multiple enrollments (or to two students at the same school) does not fan out or
-- duplicate the org in the parent's roles.
parent_orgs as (
    select
        parentusi,
        schoolid,
        row_number() over (
            partition by parentusi
            order by max_entrydate desc, schoolid
        ) as seq
    from (
        select sca.parentusi, s.schoolid, max(ssa.entrydate) as max_entrydate
        from edfi.studentparentassociation sca
        join edfi.studentschoolassociation ssa
            on sca.studentusi = ssa.studentusi
        join edfi.school s
            on ssa.schoolid = s.schoolid
        group by sca.parentusi, s.schoolid
    ) distinct_parent_school
),
parent_primary_org as (
    select parentusi, schoolid
    from parent_orgs
    where seq = 1
),
parent_roles as (
    select
        parentusi,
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
        ) as roles
    from parent_orgs
    group by parentusi
),
formatted_users_parents as (
    select
        md5(
            case
                when parent_primary_org.schoolid is null then concat('PAR-', parentUniqueId::text)
                else concat('PAR-', parentUniqueId::text, '-', parent_primary_org.schoolid::text)
            end
        ) as "sourcedId",
        'active' as "status",
        parent.lastmodifieddate as "dateLastModified",
        null::text as "userMasterIdentifier",
        case when parent_emails.electronicmailaddress is null then '' else parent_emails.electronicmailaddress end as "username",
        json_build_array(json_build_object(
            'type', 'parentUniqueId',
            'identifier', parent.parentUniqueId
        )) as "userIds",
        'true' as "enabledUser",
        parent.firstname as "givenName",
        parent.lastsurname as "familyName",
        parent.middlename as "middleName",
        null::text as "preferredFirstName",  -- DS4 doesn't have preferredfirstname column
        null::text as "preferredMiddleName",
        null::text as "preferredLastName",  -- DS4 doesn't have preferredlastsurname column
        null::text as "pronouns",
        'parent' as "role",
        parent_roles.roles AS "roles",
        null::text as "userProfiles",
        parent.parentUniqueId as "identifier",
        parent_primary_org.schoolid as "educationOrganizationId",
        parent.parentusi as "participantUSI",
        parent_emails.electronicmailaddress as "email",
        null::text as "sms",
        null::text as "phone",
        null::json as "agents",
        null::json as "grades",
        null::text as "password",
        json_build_object(
            'edfi', json_build_object(
                'resource', 'parents',
                'naturalKey', json_build_object(
                    'parentUniqueId', parentUniqueId
                ),
                'educationOrganizationId', parent_primary_org.schoolid
            )
        ) AS metadata
    from edfi.parent
        left join parent_emails
            on parent.parentusi = parent_emails.parentusi
        left join parent_roles
            on parent.parentusi = parent_roles.parentusi
        left join parent_primary_org
            on parent.parentusi = parent_primary_org.parentusi
)
-- property documentation at
-- https://www.imsglobal.org/sites/default/files/spec/oneroster/v1p2/rostering-restbinding/OneRosterv1p2RosteringService_RESTBindv1p0.html#Main6p26p2
select * from formatted_users_student
union all
select * from formatted_users_staff
union all
select * from formatted_users_parents;

-- Add an index so the materialized view can be refreshed _concurrently_:
create index if not exists users_sourcedid ON oneroster12.users ("sourcedId");
create index if not exists users_participantusi ON oneroster12.users ("participantUSI");
