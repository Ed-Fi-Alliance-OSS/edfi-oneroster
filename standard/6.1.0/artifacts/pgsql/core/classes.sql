-- SPDX-License-Identifier: Apache-2.0
-- Licensed to 1EdTech Consortium, Inc. under one or more agreements.
-- 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
-- See the LICENSE and NOTICES files in the project root for more information.

drop index if exists oneroster12.classes_sourcedid;
drop materialized view if exists oneroster12.classes;
--
create materialized view if not exists oneroster12.classes as
with section as (
    select * from edfi.section
),
courseoffering as (
    -- avoid column ambiguity in next step
    select
        off.*,
        sch.localEducationAgencyId
    from edfi.courseoffering off
        join edfi.school sch
            on off.schoolid = sch.schoolid
),
periods as (
    select
        sectionidentifier, localcoursecode, schoolid, schoolyear, sessionname,
        jsonb_agg(distinct classperiodname) as periods
    from edfi.sectionclassperiod
    group by sectionidentifier, localcoursecode, schoolid, schoolyear, sessionname
),
-- property documentation at
-- https://www.imsglobal.org/sites/default/files/spec/oneroster/v1p2/rostering-restbinding/OneRosterv1p2RosteringService_RESTBindv1p0.html#Main6p6p2
classes as (
	select
	    md5(concat(
            lower(section.localcoursecode)::varchar,
            '-', section.schoolid::varchar,
            '-', section.schoolyear::varchar,
            '-', lower(section.sectionidentifier)::varchar,
            '-', lower(section.sessionname)::varchar)
        ) as "sourcedId", -- unique ID constructed from natural key of Ed-Fi Sections (incl. SchoolYear)
	    'active' as "status",
	    section.lastmodifieddate as "dateLastModified",
	    -- OneRoster requires a title. LocalCourseTitle is optional in Ed-Fi, so when
	    -- it is blank fall back to the course's CourseTitle, which Ed-Fi requires.
	    coalesce(
            nullif(trim(courseoffering.localcoursetitle), ''),
            course.coursetitle,
            ''
        ) as "title", -- consider adding section_id here?
	    section.localcoursecode as "classCode",
	    'scheduled' as "classType", -- do we need a homeroom indicator?
	    section.locationclassroomidentificationcode as "location",
	    null as "grades",
	    null as "subjects",
	    json_build_object(
            'href', concat('/courses/', md5(concat(
                courseoffering.educationOrganizationId::varchar,
                '-', courseoffering.courseCode::varchar
            ))),
            'sourcedId', md5(concat(
                courseoffering.educationOrganizationId::varchar,
                '-', courseoffering.courseCode::varchar)
            ),  -- unique ID constructed from natural key of Ed-Fi Courses
            'type', 'course'
        ) as "course",
	    json_build_object(
            'href', concat('/orgs/', md5(section.schoolid::varchar)),
            'sourcedId', md5(
                section.schoolid::varchar
            ),  -- unique ID constructed from natural key of Ed-Fi Schools
            'type', 'org'
        ) as "school",
	    jsonb_build_array(json_build_object(
            'href', concat('/academicSessions/', md5(concat(
                section.schoolid::varchar,
                '-', section.schoolyear::varchar,
                '-', section.sessionname::varchar
            ))),
            'sourcedId', md5(concat(
                section.schoolid::varchar,
                '-', section.schoolyear::varchar,
                '-', section.sessionname::varchar)
            ), -- unique ID constructed from natural key of Ed-Fi Sessions
            'type', 'academicSession'
        )) as "terms",
	    null as "subjectCodes",
	    periods.periods as "periods",
        null as resources,
            section.schoolid as "educationOrganizationId",
        json_build_object(
            'edfi', json_build_object(
                'resource', 'sections',
                'naturalKey', json_build_object(
                    'localCourseCode', section.localcoursecode,
                    'schoolid', section.schoolid,
                    'sectionIdentifier', section.sectionidentifier,
                    'sessionName', section.sessionname
                )
            )
        ) AS metadata
	from section
	    join courseoffering
            on section.localcoursecode = courseoffering.localcoursecode
            AND section.schoolid = courseoffering.schoolid
            AND section.schoolyear = courseoffering.schoolyear
            AND section.sessionname = courseoffering.sessionname
	    left join edfi.course course
            on courseoffering.coursecode = course.coursecode
            and courseoffering.educationorganizationid = course.educationorganizationid
	    left join periods
            on section.sectionidentifier = periods.sectionidentifier
            and section.localcoursecode = periods.localcoursecode
            and section.schoolid = periods.schoolid
            and section.schoolyear = periods.schoolyear
            and section.sessionname = periods.sessionname
)
select * from classes;

-- Add an index so the materialized view can be refreshed _concurrently_:
create index if not exists classes_sourcedid ON oneroster12.classes ("sourcedId");

-- Authorization filters: org id lookups
create index if not exists classes_educationorganizationid on oneroster12.classes ("educationOrganizationId");
