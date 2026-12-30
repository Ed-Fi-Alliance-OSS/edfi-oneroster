-- SPDX-License-Identifier: Apache-2.0
-- Licensed to 1EdTech Consortium, Inc. under one or more agreements.
-- 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
-- See the LICENSE and NOTICES files in the project root for more information.

-- Each block inserts a default only when the Ed-Fi value has no mapping yet, whatever it is
-- mapped to, so a host's changed mappings are kept on redeploy (same match as the MSSQL MERGE).

-- CalendarEventDescriptor mapping
insert into edfi.descriptormapping (namespace,                                 value,                                  mappednamespace,                                         mappedvalue, discriminator)
select v.* from (
                       values ('uri://ed-fi.org/CalendarEventDescriptor', 'Emergency day',                        'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'FALSE',     'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Holiday',                              'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'FALSE',     'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Instructional day',                    'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'TRUE',      'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Make-up day',                          'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'TRUE',      'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Other',                                'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'FALSE',     'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Strike',                               'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'FALSE',     'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Student late arrival/early dismissal', 'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'TRUE',      'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Teacher only day',                     'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'FALSE',     'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Weather day',                          'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'FALSE',     'edfi.CalendarEventDescriptor'),
                              ('uri://ed-fi.org/CalendarEventDescriptor', 'Non-instructional day',                'uri://1edtech.org/oneroster12/CalendarEventDescriptor', 'FALSE',     'edfi.CalendarEventDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);

-- ClassroomPositionDescriptor mapping
insert into edfi.descriptormapping (namespace,                                 value,                    mappednamespace,                                             mappedvalue, discriminator)
select v.* from (
                       values ('uri://ed-fi.org/ClassroomPositionDescriptor', 'Assistant Teacher',  'uri://1edtech.org/oneroster12/ClassroomPositionDescriptor', 'FALSE',     'edfi.ClassroomPositionDescriptor'),
                              ('uri://ed-fi.org/ClassroomPositionDescriptor', 'Substitute Teacher', 'uri://1edtech.org/oneroster12/ClassroomPositionDescriptor', 'FALSE',     'edfi.ClassroomPositionDescriptor'),
                              ('uri://ed-fi.org/ClassroomPositionDescriptor', 'Support Teacher',    'uri://1edtech.org/oneroster12/ClassroomPositionDescriptor', 'FALSE',     'edfi.ClassroomPositionDescriptor'),
                              ('uri://ed-fi.org/ClassroomPositionDescriptor', 'Teacher of Record',  'uri://1edtech.org/oneroster12/ClassroomPositionDescriptor', 'TRUE',      'edfi.ClassroomPositionDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);

-- TermDescriptor mapping
insert into edfi.descriptormapping (namespace,                        value,                mappednamespace,                              mappedvalue,  discriminator)
select v.* from (
                       values ('uri://ed-fi.org/TermDescriptor', 'Semester',         'uri://1edtech.org/oneroster12/TermDescriptor', 'semester',      'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Fall Semester',    'uri://1edtech.org/oneroster12/TermDescriptor', 'semester',      'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Spring Semester',  'uri://1edtech.org/oneroster12/TermDescriptor', 'semester',      'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Summer Semester',  'uri://1edtech.org/oneroster12/TermDescriptor', 'semester',      'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Quarter',          'uri://1edtech.org/oneroster12/TermDescriptor', 'term',          'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'First Quarter',    'uri://1edtech.org/oneroster12/TermDescriptor', 'term',          'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Second Quarter',   'uri://1edtech.org/oneroster12/TermDescriptor', 'term',          'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Third Quarter',    'uri://1edtech.org/oneroster12/TermDescriptor', 'term',          'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Fourth Quarter',   'uri://1edtech.org/oneroster12/TermDescriptor', 'term',          'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Trimester',        'uri://1edtech.org/oneroster12/TermDescriptor', 'gradingPeriod', 'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'First Trimester',  'uri://1edtech.org/oneroster12/TermDescriptor', 'gradingPeriod', 'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Second Trimester', 'uri://1edtech.org/oneroster12/TermDescriptor', 'gradingPeriod', 'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Third Trimester',  'uri://1edtech.org/oneroster12/TermDescriptor', 'gradingPeriod', 'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'MiniTerm',         'uri://1edtech.org/oneroster12/TermDescriptor', 'term',          'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Year Round',       'uri://1edtech.org/oneroster12/TermDescriptor', 'schoolYear',    'edfi.TermDescriptor'),
                              ('uri://ed-fi.org/TermDescriptor', 'Other',            'uri://1edtech.org/oneroster12/TermDescriptor', 'term',          'edfi.TermDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);

-- RaceDescriptor mapping
insert into edfi.descriptormapping (namespace,                        value,                                 mappednamespace,                                mappedvalue,                            discriminator)
select v.* from (
                       values ('uri://ed-fi.org/RaceDescriptor', 'American Indian or Alaska Native',    'uri://1edtech.org/oneroster12/RaceDescriptor', 'americanIndianOrAlaskaNative',         'edfi.RaceDescriptor'),
                              ('uri://ed-fi.org/RaceDescriptor', 'Asian',                               'uri://1edtech.org/oneroster12/RaceDescriptor', 'asian',                                'edfi.RaceDescriptor'),
                              ('uri://ed-fi.org/RaceDescriptor', 'Black or African American',           'uri://1edtech.org/oneroster12/RaceDescriptor', 'blackOrAfricanAmerican',               'edfi.RaceDescriptor'),
                              ('uri://ed-fi.org/RaceDescriptor', 'Native Hawaiian or Pacific Islander', 'uri://1edtech.org/oneroster12/RaceDescriptor', 'nativeHawaiianOrOtherPacificIslander', 'edfi.RaceDescriptor'),
                              ('uri://ed-fi.org/RaceDescriptor', 'White',                               'uri://1edtech.org/oneroster12/RaceDescriptor', 'white',                                'edfi.RaceDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);

-- SexDescriptor mapping
insert into edfi.descriptormapping (namespace,                       value,          mappednamespace,                               mappedvalue,   discriminator)
select v.* from (
                       values ('uri://ed-fi.org/SexDescriptor', 'Female',       'uri://1edtech.org/oneroster12/SexDescriptor', 'female',      'edfi.SexDescriptor'),
                              ('uri://ed-fi.org/SexDescriptor', 'Male',         'uri://1edtech.org/oneroster12/SexDescriptor', 'male',        'edfi.SexDescriptor'),
                              ('uri://ed-fi.org/SexDescriptor', 'Non-binary',   'uri://1edtech.org/oneroster12/SexDescriptor', 'other',       'edfi.SexDescriptor'),
                              ('uri://ed-fi.org/SexDescriptor', 'Not Selected', 'uri://1edtech.org/oneroster12/SexDescriptor', 'unspecified', 'edfi.SexDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);

-- StaffClassificationDescriptor mapping
insert into edfi.descriptormapping (namespace,                                       value,                                 mappednamespace,                                              mappedvalue,              discriminator)
select v.* from (
                       values ('uri://ed-fi.org/StaffClassificationDescriptor', 'Pre-Kindergarten Teacher',            'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Kindergarten Teacher',                'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Elementary Teacher',                  'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Secondary Teacher',                   'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Paraprofessional/Instructional Aide', 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'aide',                  'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Ungraded Teacher',                    'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Elementary School Counselor',         'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'counselor',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Secondary School Counselor',          'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'counselor',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'School Counselor',                    'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'counselor',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'LEA Administrator',                   'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'districtAdministrator', 'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'LEA Administrative Support Staff',    'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'districtAdministrator', 'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'School Administrator',                'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'siteAdministrator',     'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'School Administrative Support Staff', 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'siteAdministrator',     'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Assistant Principal',                 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'principal',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Assistant Superintendent',            'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'districtAdministrator', 'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Counselor',                           'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'counselor',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Instructional Aide',                  'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'aide',                  'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Instructional Coordinator',           'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'LEA System Administrator',            'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'districtAdministrator', 'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Principal',                           'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'principal',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'School Leader',                       'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'siteAdministrator',     'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'State Administrator',                 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'districtAdministrator', 'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Substitute Teacher',                  'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Superintendent',                      'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'districtAdministrator', 'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Teacher',                             'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'School Psychologist',                 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'counselor',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Student Support Services Staff (w/o Psychology)', 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'counselor',             'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Library/Media Support Staff',         'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'aide',                  'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Librarian/Media Specialist',          'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor'),
                              ('uri://ed-fi.org/StaffClassificationDescriptor', 'Instr Coordinator and Supervisor to the Staff', 'uri://1edtech.org/oneroster12/StaffClassificationDescriptor', 'teacher',               'edfi.StaffClassificationDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);

-- Left unmapped on purpose: too broad to map reliably. Staff with a school association whose
-- classifications are all unmapped get role 'teacher' if they teach any section, and are left
-- out of /users if they teach none. Add a mapping for these values to give such staff a role.
-- { "namespace": "uri://ed-fi.org/StaffClassificationDescriptor", "value": "All Other Support Staff",                         "mappedNamespace": "uri://1edtech.org/oneroster12/StaffClassificationDescriptor", "mappedValue": "?" }
-- { "namespace": "uri://ed-fi.org/StaffClassificationDescriptor", "value": "Missing",                                         "mappedNamespace": "uri://1edtech.org/oneroster12/StaffClassificationDescriptor", "mappedValue": "?" }
-- { "namespace": "uri://ed-fi.org/StaffClassificationDescriptor", "value": "LEA Specialist",                                  "mappedNamespace": "uri://1edtech.org/oneroster12/StaffClassificationDescriptor", "mappedValue": "?" }
-- { "namespace": "uri://ed-fi.org/StaffClassificationDescriptor", "value": "Operational Support",                             "mappedNamespace": "uri://1edtech.org/oneroster12/StaffClassificationDescriptor", "mappedValue": "?" }
-- { "namespace": "uri://ed-fi.org/StaffClassificationDescriptor", "value": "Other",                                           "mappedNamespace": "uri://1edtech.org/oneroster12/StaffClassificationDescriptor", "mappedValue": "?" }
-- { "namespace": "uri://ed-fi.org/StaffClassificationDescriptor", "value": "School Specialist",                               "mappedNamespace": "uri://1edtech.org/oneroster12/StaffClassificationDescriptor", "mappedValue": "?" }
-- { "namespace": "uri://ed-fi.org/StaffClassificationDescriptor", "value": "Support Services Staff",                          "mappedNamespace": "uri://1edtech.org/oneroster12/StaffClassificationDescriptor", "mappedValue": "?" }

-- StaffIdentificationSystemDescriptor mapping: TRUE = returned in userIds. Unmapped values are never returned.
insert into edfi.descriptormapping (namespace, value, mappednamespace, mappedvalue, discriminator)
select v.* from (
                values ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'State',                    'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'TRUE',  'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'District',                 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'TRUE',  'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'School',                   'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'TRUE',  'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'SSN',                      'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Canadian SIN',             'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Drivers License',          'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Health Record',            'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Medicaid',                 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'US Visa',                  'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Selective Service',        'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'PIN',                      'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Professional Certificate', 'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Federal',                  'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Other Federal',            'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StaffIdentificationSystemDescriptor', 'Other',                    'uri://1edtech.org/oneroster12/StaffIdentificationSystemDescriptor', 'FALSE', 'edfi.StaffIdentificationSystemDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);

-- StudentIdentificationSystemDescriptor mapping: TRUE = returned in userIds. Unmapped values are never returned.
insert into edfi.descriptormapping (namespace, value, mappednamespace, mappedvalue, discriminator)
select v.* from (
                values ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'State',            'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'TRUE',  'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'District',         'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'TRUE',  'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'School',           'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'TRUE',  'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'Local',            'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'TRUE',  'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'Student Number',   'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'TRUE',  'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'SSN',              'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'Canadian SIN',     'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'Federal',          'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'Family',           'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'National Migrant', 'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'State Migrant',    'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor'),
                       ('uri://ed-fi.org/StudentIdentificationSystemDescriptor', 'Other',            'uri://1edtech.org/oneroster12/StudentIdentificationSystemDescriptor', 'FALSE', 'edfi.StudentIdentificationSystemDescriptor')
) as v (namespace, value, mappednamespace, mappedvalue, discriminator)
where not exists (select 1 from edfi.descriptormapping m
                  where m.namespace = v.namespace and m.value = v.value and m.mappednamespace = v.mappednamespace);
