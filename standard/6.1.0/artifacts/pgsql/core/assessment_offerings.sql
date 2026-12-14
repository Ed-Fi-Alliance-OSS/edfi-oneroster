-- SPDX-License-Identifier: Apache-2.0
-- Licensed to 1EdTech Consortium, Inc. under one or more agreements.
-- 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
-- See the LICENSE and NOTICES files in the project root for more information.

-- Assessment rostering (provisional): one offering per Ed-Fi AssessmentAdministration, offered by
-- its assigning organization. Mapping: docs/design/assessment-rostering-mappings.md
drop index if exists oneroster12.assessmentofferings_sourcedid;
drop index if exists oneroster12.assessmentofferings_assessmentsourcedid;
drop materialized view if exists oneroster12.assessmentofferings;
--
create materialized view if not exists oneroster12.assessmentofferings as
with administration as (
    -- Key parts for sourcedIds: lower case, then '\' and '|' escaped
    select
        aa.*,
        replace(replace(lower(aa.namespace), '\', '\\'), '|', '\|') as k_namespace,
        replace(replace(lower(aa.assessmentidentifier), '\', '\\'), '|', '\|') as k_assessmentidentifier,
        replace(replace(lower(aa.administrationidentifier), '\', '\\'), '|', '\|') as k_administrationidentifier
    from edfi.assessmentadministration aa
),
published_orgs as (
    -- The organizations the orgs view publishes; a reference to any other is left null
    select schoolid as educationorganizationid from edfi.school
    union
    select localeducationagencyid from edfi.localeducationagency
    union
    select stateeducationagencyid from edfi.stateeducationagency
),
periods as (
    -- The testing window runs from the earliest begin date to the latest end date, and has no end
    -- when any period is open-ended. Each period is kept for metadata.
    select
        p.namespace,
        p.assessmentidentifier,
        p.assigningeducationorganizationid,
        p.administrationidentifier,
        min(p.begindate) as startdate,
        case when bool_and(p.enddate is not null) then max(p.enddate) end as enddate,
        json_agg(
            json_build_object('beginDate', to_char(p.begindate, 'YYYY-MM-DD'), 'endDate', to_char(p.enddate, 'YYYY-MM-DD'))
            order by p.begindate, p.enddate nulls last
        ) as periods
    from edfi.assessmentadministrationperiod p
    group by p.namespace, p.assessmentidentifier, p.assigningeducationorganizationid, p.administrationidentifier
),
participation as (
    select
        p.namespace,
        p.assessmentidentifier,
        p.assigningeducationorganizationid,
        p.administrationidentifier,
        json_agg(
            json_strip_nulls(json_build_object(
                'educationOrganizationId', p.participatingeducationorganizationid,
                'org', case when participating_org.educationorganizationid is not null then json_build_object(
                    'href', concat('/../../rostering/v1p2/orgs/', md5(p.participatingeducationorganizationid::text)),
                    'sourcedId', md5(p.participatingeducationorganizationid::text),
                    'type', 'org'
                ) end
            ))
            order by p.participatingeducationorganizationid
        ) as organizations,
        max(p.lastmodifieddate) as lastmodifieddate
    from edfi.assessmentadministrationparticipation p
        left join published_orgs participating_org
            on participating_org.educationorganizationid = p.participatingeducationorganizationid
    group by p.namespace, p.assessmentidentifier, p.assigningeducationorganizationid, p.administrationidentifier
)
select
    md5(concat(
        aa.k_namespace,
        '|', aa.k_assessmentidentifier,
        '|', aa.assigningeducationorganizationid::text,
        '|', aa.k_administrationidentifier
    )) as "sourcedId", -- unique ID constructed from natural key of Ed-Fi AssessmentAdministrations
    'active' as "status",
    -- The participation rows are separate resources; periods are part of the administration
    greatest(aa.lastmodifieddate, participation.lastmodifieddate) as "dateLastModified",
    aa.administrationidentifier as "title",
    json_build_object(
        'href', concat('/assessments/', md5(concat(aa.k_namespace, '|', aa.k_assessmentidentifier))),
        'sourcedId', md5(concat(aa.k_namespace, '|', aa.k_assessmentidentifier)),
        'type', 'assessment'
    ) as "assessment",
    case when assigning_org.educationorganizationid is not null then json_build_object(
        'href', concat('/../../rostering/v1p2/orgs/', md5(aa.assigningeducationorganizationid::text)),
        'sourcedId', md5(aa.assigningeducationorganizationid::text),
        'type', 'org'
    ) end as "org",
    to_char(periods.startdate, 'YYYY-MM-DD') as "startDate",
    to_char(periods.enddate, 'YYYY-MM-DD') as "endDate",
    -- Ed-Fi links sections to the assessment, not the administration
    null::json as "class",
    -- Ed-Fi administrations have no link to a session
    '[]'::json as "terms",
    json_build_object(
        'edfi', json_strip_nulls(json_build_object(
            'resource', 'assessmentAdministrations',
            'naturalKey', json_build_object(
                'namespace', aa.namespace,
                'assessmentIdentifier', aa.assessmentidentifier,
                'assigningEducationOrganizationId', aa.assigningeducationorganizationid,
                'administrationIdentifier', aa.administrationidentifier
            ),
            'participatingEducationOrganizations', participation.organizations,
            'testingPeriods', periods.periods
        ))
    ) as metadata,
    -- Sub-collection /assessments/{id}/assessmentOfferings
    md5(concat(aa.k_namespace, '|', aa.k_assessmentidentifier)) as "assessmentSourcedId",
    -- Authorization: the exact key. The sourcedId ignores case, so two offerings can share one
    md5(json_build_array(
        aa.namespace, aa.assessmentidentifier, aa.assigningeducationorganizationid, aa.administrationidentifier
    )::text) as "authorizationKey"
from administration aa
    left join published_orgs assigning_org
        on assigning_org.educationorganizationid = aa.assigningeducationorganizationid
    left join periods
        on periods.namespace = aa.namespace
        and periods.assessmentidentifier = aa.assessmentidentifier
        and periods.assigningeducationorganizationid = aa.assigningeducationorganizationid
        and periods.administrationidentifier = aa.administrationidentifier
    left join participation
        on participation.namespace = aa.namespace
        and participation.assessmentidentifier = aa.assessmentidentifier
        and participation.assigningeducationorganizationid = aa.assigningeducationorganizationid
        and participation.administrationidentifier = aa.administrationidentifier;

create index if not exists assessmentofferings_sourcedid on oneroster12.assessmentofferings ("sourcedId");

-- Sub-collection lookups
create index if not exists assessmentofferings_assessmentsourcedid on oneroster12.assessmentofferings ("assessmentSourcedId");

-- Authorization filter
create index if not exists assessmentofferings_authorizationkey on oneroster12.assessmentofferings ("authorizationKey");
