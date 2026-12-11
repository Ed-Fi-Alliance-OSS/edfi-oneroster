// SPDX-License-Identifier: Apache-2.0
// Licensed to 1EdTech Consortium, Inc. under one or more agreements.
// 1EdTech Consortium, Inc. licenses this file to you under the Apache License, Version 2.0.
// See the LICENSE and NOTICES files in the project root for more information.

import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';

import { RECOMMENDED_MAX_PAGE_SIZE } from '../../src/utils/paginationLimits.js';

describe('envValidator', () => {
  let originalEnv;
  let validateEnvironmentVariables;
  let validateAndExit;

  beforeEach(async () => {
    // Save original environment
    originalEnv = { ...process.env };

    // Set up a valid default environment
    process.env.PORT = '3000';
    process.env.DB_TYPE = 'postgres';
    process.env.CONNECTION_CONFIG = '{"adminConnection": "test"}';
    process.env.PG_BOSS_CONNECTION_CONFIG = '{"adminConnection": "test"}';
    process.env.OAUTH2_ISSUERBASEURL = 'https://auth.example.com';
    process.env.OAUTH2_AUDIENCE = 'https://api.example.com';
    process.env.OAUTH2_TOKENSIGNINGALG = 'RS256';
    process.env.OAUTH2_PUBLIC_KEY_PEM = '-----BEGIN PUBLIC KEY-----\ntest\n-----END PUBLIC KEY-----';
    process.env.MULTITENANCY_ENABLED = 'false';
    delete process.env.MAX_PAGE_SIZE;
    delete process.env.DB_REQUEST_TIMEOUT;
    delete process.env.ENABLE_SWAGGER_UI;
    delete process.env.ENABLE_OPEN_API_METADATA;
    delete process.env.CORRELATION_ID_ENABLED;
    delete process.env.CORRELATION_ID_RESPONSE_HEADER;
    delete process.env.CORRELATION_ID_HEADER_NAMES;

    // Import the module
    const envValidator = await import('../../src/utils/envValidator.js');
    validateEnvironmentVariables = envValidator.validateEnvironmentVariables;
    validateAndExit = envValidator.validateAndExit;
  });

  afterEach(() => {
    Object.keys(process.env).forEach(k => { if (!(k in originalEnv)) delete process.env[k]; });
    Object.assign(process.env, originalEnv);
    jest.restoreAllMocks();
  });

  describe('validateEnvironmentVariables', () => {
    test('should pass validation with all required variables set correctly', () => {
      const result = validateEnvironmentVariables();
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    describe('PORT validation', () => {
      test('should pass if PORT is not set (defaults to 3000)', () => {
        delete process.env.PORT;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(expect.stringMatching(/PORT/));
      });

      test('should fail if PORT is not a valid integer', () => {
        process.env.PORT = 'notanumber';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('PORT must be a valid integer between 1 and 65535 if set');
      });

      test('should fail if PORT is out of range (0)', () => {
        process.env.PORT = '0';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('PORT must be a valid integer between 1 and 65535 if set');
      });

      test('should fail if PORT is out of range (65536)', () => {
        process.env.PORT = '65536';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('PORT must be a valid integer between 1 and 65535 if set');
      });

      test('should pass if PORT is a valid integer in range', () => {
        process.env.PORT = '8080';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(expect.stringMatching(/PORT/));
      });
    });

    describe('LOG_LEVEL validation', () => {
      test('should pass if LOG_LEVEL is not set (defaults to info)', () => {
        delete process.env.LOG_LEVEL;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(expect.stringMatching(/LOG_LEVEL/));
      });

      test.each(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent', 'DEBUG'])(
        'should pass if LOG_LEVEL is "%s"',
        (level) => {
          process.env.LOG_LEVEL = level;
          const result = validateEnvironmentVariables();
          expect(result.isValid).toBe(true);
          expect(result.errors).not.toContain(expect.stringMatching(/LOG_LEVEL/));
        }
      );

      test('should fail if LOG_LEVEL is not a recognized level', () => {
        process.env.LOG_LEVEL = 'verbose';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(
          'LOG_LEVEL must be one of: fatal, error, warn, info, debug, trace, silent'
        );
      });
    });

    describe.each(['ENABLE_SWAGGER_UI', 'ENABLE_OPEN_API_METADATA'])('%s validation', (name) => {
      const invalidError = `${name} must be either "true" or "false" if set`;

      test(`should pass if ${name} is not set (defaults to enabled)`, () => {
        delete process.env[name];
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });

      test.each(['true', 'TRUE'])(`should pass if ${name} is "%s"`, (value) => {
        process.env[name] = value;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });

      // A near-miss value must abort startup rather than be read as "not false", which would
      // leave the endpoint mounted.
      test.each(['0', '1', 'no', 'yes', 'off', 'disabled'])(
        `should fail if ${name} is "%s"`,
        (value) => {
          process.env[name] = value;
          const result = validateEnvironmentVariables();
          expect(result.isValid).toBe(false);
          expect(result.errors).toContain(invalidError);
        }
      );
    });

    describe.each(['CORRELATION_ID_ENABLED', 'CORRELATION_ID_RESPONSE_HEADER'])('%s validation', (name) => {
      const invalidError = `${name} must be either "true" or "false" if set`;

      test.each(['true', 'FALSE', ' false '])(`should pass if ${name} is "%s"`, (value) => {
        process.env[name] = value;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test.each(['0', 'no', 'off'])(`should fail if ${name} is "%s"`, (value) => {
        process.env[name] = value;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });
    });

    describe('CORRELATION_ID_HEADER_NAMES validation', () => {
      const invalidError = 'CORRELATION_ID_HEADER_NAMES must be a comma-separated list of valid HTTP header names';

      test.each(['X-Correlation-ID', 'X-Request-ID, traceparent', ' Correlation-ID ,'])(
        'should pass with "%s"',
        (value) => {
          process.env.CORRELATION_ID_HEADER_NAMES = value;
          const result = validateEnvironmentVariables();
          expect(result.isValid).toBe(true);
        }
      );

      test.each(['X Correlation ID', 'X-Request-ID,Bad:Header', 'X-Id\r\nSet-Cookie'])(
        'should fail with %j',
        (value) => {
          process.env.CORRELATION_ID_HEADER_NAMES = value;
          const result = validateEnvironmentVariables();
          expect(result.isValid).toBe(false);
          expect(result.errors).toContain(invalidError);
        }
      );
    });

    describe('Swagger UI / OpenAPI metadata combination', () => {
      const incoherentError = 'ENABLE_SWAGGER_UI cannot be enabled when ENABLE_OPEN_API_METADATA is false; unset ENABLE_SWAGGER_UI or set it to false';

      test.each([
        ['false', 'false'],
        ['false', 'true'],
        ['true', 'true'],
      ])('should pass with ENABLE_SWAGGER_UI=%s and ENABLE_OPEN_API_METADATA=%s', (ui, metadata) => {
        process.env.ENABLE_SWAGGER_UI = ui;
        process.env.ENABLE_OPEN_API_METADATA = metadata;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(incoherentError);
      });

      // The console derives its spec URL from its own path, so it could only fail to load.
      test('should fail when the UI is served without the OpenAPI document', () => {
        process.env.ENABLE_SWAGGER_UI = 'true';
        process.env.ENABLE_OPEN_API_METADATA = 'false';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(incoherentError);
      });

      // An unset UI follows the OpenAPI metadata setting, so disabling the document alone is a
      // valid way to turn both off.
      test('should pass when the UI is unset and the OpenAPI document is disabled', () => {
        delete process.env.ENABLE_SWAGGER_UI;
        process.env.ENABLE_OPEN_API_METADATA = 'false';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(incoherentError);
      });
    });

    describe('MAX_PAGE_SIZE validation', () => {
      const invalidError = 'MAX_PAGE_SIZE must be a positive integer if set';

      test('should pass if MAX_PAGE_SIZE is not set (defaults to 500)', () => {
        delete process.env.MAX_PAGE_SIZE;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });

      test('should pass if MAX_PAGE_SIZE is a positive integer', () => {
        process.env.MAX_PAGE_SIZE = '250';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });

      test('should fail if MAX_PAGE_SIZE is not a number', () => {
        process.env.MAX_PAGE_SIZE = 'notanumber';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      test('should fail if MAX_PAGE_SIZE is zero', () => {
        process.env.MAX_PAGE_SIZE = '0';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      test('should fail if MAX_PAGE_SIZE is negative', () => {
        process.env.MAX_PAGE_SIZE = '-100';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      test('should fail if MAX_PAGE_SIZE is a decimal', () => {
        process.env.MAX_PAGE_SIZE = '10.5';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      // Number() would coerce these to a valid integer; only plain digits are accepted.
      test.each(['1e3', '0x10', '+500', '500abc'])('should fail if MAX_PAGE_SIZE is "%s"', (value) => {
        process.env.MAX_PAGE_SIZE = value;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      test('should fail if MAX_PAGE_SIZE is not a safe integer', () => {
        process.env.MAX_PAGE_SIZE = '9007199254740993';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      test.each([
        String(RECOMMENDED_MAX_PAGE_SIZE),
        String(RECOMMENDED_MAX_PAGE_SIZE + 1),
        '30000',
        '50000',
        '500000',
      ])('should pass if MAX_PAGE_SIZE is %s', (value) => {
        process.env.MAX_PAGE_SIZE = value;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });
    });

    describe('DB_REQUEST_TIMEOUT validation', () => {
      const invalidError = 'DB_REQUEST_TIMEOUT must be a non-negative integer of milliseconds if set';

      test('should pass if DB_REQUEST_TIMEOUT is not set (defaults to 30000)', () => {
        delete process.env.DB_REQUEST_TIMEOUT;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });

      test('should pass if DB_REQUEST_TIMEOUT is a positive integer', () => {
        process.env.DB_REQUEST_TIMEOUT = '120000';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });

      test('should pass if DB_REQUEST_TIMEOUT is zero (timeout disabled)', () => {
        process.env.DB_REQUEST_TIMEOUT = '0';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
        expect(result.errors).not.toContain(invalidError);
      });

      test('should fail if DB_REQUEST_TIMEOUT is not a number', () => {
        process.env.DB_REQUEST_TIMEOUT = '30 seconds';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      test('should fail if DB_REQUEST_TIMEOUT is negative', () => {
        process.env.DB_REQUEST_TIMEOUT = '-1';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });

      test('should fail if DB_REQUEST_TIMEOUT is a decimal', () => {
        process.env.DB_REQUEST_TIMEOUT = '1500.5';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(invalidError);
      });
    });

    describe('DB_TYPE validation', () => {
      test('should fail if DB_TYPE is not set', () => {
        delete process.env.DB_TYPE;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('DB_TYPE must not be empty');
      });

      test('should fail if DB_TYPE is empty string', () => {
        process.env.DB_TYPE = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('DB_TYPE must not be empty');
      });

      test('should fail if DB_TYPE is not "mssql" or "postgres"', () => {
        process.env.DB_TYPE = 'mysql';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('DB_TYPE must be either "mssql" or "postgres"');
      });

      test('should pass if DB_TYPE is "mssql"', () => {
        process.env.DB_TYPE = 'mssql';
        delete process.env.PG_BOSS_CONNECTION_CONFIG; // Not required for mssql
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should pass if DB_TYPE is "postgres"', () => {
        process.env.DB_TYPE = 'postgres';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });
    });


    describe('CONNECTION_CONFIG validation (single tenancy)', () => {
            test('should fail if CONNECTION_CONFIG is not valid JSON', () => {
              process.env.MULTITENANCY_ENABLED = 'false';
              process.env.CONNECTION_CONFIG = '{invalidJson:';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('CONNECTION_CONFIG must be valid JSON');
            });

            test('should fail if CONNECTION_CONFIG is missing adminConnection', () => {
              process.env.MULTITENANCY_ENABLED = 'false';
              process.env.CONNECTION_CONFIG = '{}';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('CONNECTION_CONFIG must contain a non-empty adminConnection property');
            });

            test('should fail if CONNECTION_CONFIG.adminConnection is empty', () => {
              process.env.MULTITENANCY_ENABLED = 'false';
              process.env.CONNECTION_CONFIG = '{"adminConnection": ""}';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('CONNECTION_CONFIG must contain a non-empty adminConnection property');
            });
      test('should fail if CONNECTION_CONFIG is not set when MULTITENANCY_ENABLED is false', () => {
        process.env.MULTITENANCY_ENABLED = 'false';
        delete process.env.CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('CONNECTION_CONFIG must not be empty when MULTITENANCY_ENABLED is false');
      });

      test('should fail if CONNECTION_CONFIG is empty when MULTITENANCY_ENABLED is false', () => {
        process.env.MULTITENANCY_ENABLED = 'false';
        process.env.CONNECTION_CONFIG = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('CONNECTION_CONFIG must not be empty when MULTITENANCY_ENABLED is false');
      });

      test('should not require CONNECTION_CONFIG when MULTITENANCY_ENABLED is true', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = '{"tenant1": {"adminConnection": "test"}}';
        delete process.env.CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });
    });

    describe('PG_BOSS_CONNECTION_CONFIG validation', () => {
            test('should fail if PG_BOSS_CONNECTION_CONFIG is not valid JSON when DB_TYPE is postgres', () => {
              process.env.DB_TYPE = 'postgres';
              process.env.PG_BOSS_CONNECTION_CONFIG = '{invalidJson:';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('PG_BOSS_CONNECTION_CONFIG must be valid JSON');
            });

            test('should fail if PG_BOSS_CONNECTION_CONFIG is missing adminConnection when DB_TYPE is postgres', () => {
              process.env.DB_TYPE = 'postgres';
              process.env.PG_BOSS_CONNECTION_CONFIG = '{}';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('PG_BOSS_CONNECTION_CONFIG must contain a non-empty adminConnection property');
            });

            test('should fail if PG_BOSS_CONNECTION_CONFIG.adminConnection is empty when DB_TYPE is postgres', () => {
              process.env.DB_TYPE = 'postgres';
              process.env.PG_BOSS_CONNECTION_CONFIG = '{"adminConnection": ""}';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('PG_BOSS_CONNECTION_CONFIG must contain a non-empty adminConnection property');
            });
      test('should fail if PG_BOSS_CONNECTION_CONFIG is not set when DB_TYPE is postgres', () => {
        process.env.DB_TYPE = 'postgres';
        delete process.env.PG_BOSS_CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('PG_BOSS_CONNECTION_CONFIG must not be empty when DB_TYPE is postgres');
      });

      test('should fail if PG_BOSS_CONNECTION_CONFIG is empty when DB_TYPE is postgres', () => {
        process.env.DB_TYPE = 'postgres';
        process.env.PG_BOSS_CONNECTION_CONFIG = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('PG_BOSS_CONNECTION_CONFIG must not be empty when DB_TYPE is postgres');
      });

      test('should not require PG_BOSS_CONNECTION_CONFIG when DB_TYPE is mssql', () => {
        process.env.DB_TYPE = 'mssql';
        delete process.env.PG_BOSS_CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });
    });

    describe('OAUTH2_ISSUERBASEURL validation', () => {
      test('should fail if OAUTH2_ISSUERBASEURL is not set', () => {
        delete process.env.OAUTH2_ISSUERBASEURL;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_ISSUERBASEURL must not be empty');
      });

      test('should fail if OAUTH2_ISSUERBASEURL is empty string', () => {
        process.env.OAUTH2_ISSUERBASEURL = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_ISSUERBASEURL must not be empty');
      });
    });

    describe('OAUTH2_AUDIENCE validation', () => {
      test('should fail if OAUTH2_AUDIENCE is not set', () => {
        delete process.env.OAUTH2_AUDIENCE;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_AUDIENCE must not be empty');
      });

      test('should fail if OAUTH2_AUDIENCE is empty string', () => {
        process.env.OAUTH2_AUDIENCE = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_AUDIENCE must not be empty');
      });
    });

    describe('OAUTH2_TOKENSIGNINGALG validation', () => {
      test('should fail if OAUTH2_TOKENSIGNINGALG is not set', () => {
        delete process.env.OAUTH2_TOKENSIGNINGALG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_TOKENSIGNINGALG must not be empty');
      });

      test('should fail if OAUTH2_TOKENSIGNINGALG is empty string', () => {
        process.env.OAUTH2_TOKENSIGNINGALG = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_TOKENSIGNINGALG must not be empty');
      });

      test('should fail if OAUTH2_TOKENSIGNINGALG is not "RS256"', () => {
        process.env.OAUTH2_TOKENSIGNINGALG = 'HS256';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_TOKENSIGNINGALG must be "RS256"');
      });

      test('should pass if OAUTH2_TOKENSIGNINGALG is "RS256"', () => {
        process.env.OAUTH2_TOKENSIGNINGALG = 'RS256';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });
    });

    describe('OAUTH2_PUBLIC_KEY_PEM validation', () => {
      test('should fail if OAUTH2_PUBLIC_KEY_PEM is not set', () => {
        delete process.env.OAUTH2_PUBLIC_KEY_PEM;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_PUBLIC_KEY_PEM must not be empty');
      });

      test('should fail if OAUTH2_PUBLIC_KEY_PEM is empty string', () => {
        process.env.OAUTH2_PUBLIC_KEY_PEM = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('OAUTH2_PUBLIC_KEY_PEM must not be empty');
      });
    });

    describe('TENANTS_CONNECTION_CONFIG validation (multi-tenancy)', () => {
            test('should fail if TENANTS_CONNECTION_CONFIG is not valid JSON when MULTITENANCY_ENABLED is true', () => {
              process.env.MULTITENANCY_ENABLED = 'true';
              delete process.env.TENANTS_CONFIG_MODULE;
              process.env.TENANTS_CONNECTION_CONFIG = '{invalidJson:';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('TENANTS_CONNECTION_CONFIG must be valid JSON');
            });

            test('should fail if TENANTS_CONNECTION_CONFIG is not an object when MULTITENANCY_ENABLED is true', () => {
              process.env.MULTITENANCY_ENABLED = 'true';
              delete process.env.TENANTS_CONFIG_MODULE;
              process.env.TENANTS_CONNECTION_CONFIG = '[]';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors).toContain('TENANTS_CONNECTION_CONFIG must be a JSON object mapping tenant IDs to config objects');
            });

            test('should fail if a tenant is missing adminConnection', () => {
              process.env.MULTITENANCY_ENABLED = 'true';
              delete process.env.TENANTS_CONFIG_MODULE;
              process.env.TENANTS_CONNECTION_CONFIG = '{"tenant1": {}}';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors.some(e => e.includes("TENANTS_CONNECTION_CONFIG: tenant 'tenant1' must have a non-empty adminConnection property"))).toBe(true);
            });

            test('should fail if a tenant has empty adminConnection', () => {
              process.env.MULTITENANCY_ENABLED = 'true';
              delete process.env.TENANTS_CONFIG_MODULE;
              process.env.TENANTS_CONNECTION_CONFIG = '{"tenant1": {"adminConnection": ""}}';
              const result = validateEnvironmentVariables();
              expect(result.isValid).toBe(false);
              expect(result.errors.some(e => e.includes("TENANTS_CONNECTION_CONFIG: tenant 'tenant1' must have a non-empty adminConnection property"))).toBe(true);
            });
      test('should fail if TENANTS_CONNECTION_CONFIG is not set when MULTITENANCY_ENABLED is true', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        delete process.env.TENANTS_CONFIG_MODULE;
        delete process.env.TENANTS_CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(
          'TENANTS_CONNECTION_CONFIG must not be empty when MULTITENANCY_ENABLED is true and TENANTS_CONFIG_MODULE is not set'
        );
      });

      test('should fail if TENANTS_CONNECTION_CONFIG is empty when MULTITENANCY_ENABLED is true', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        delete process.env.TENANTS_CONFIG_MODULE;
        process.env.TENANTS_CONNECTION_CONFIG = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(
          'TENANTS_CONNECTION_CONFIG must not be empty when MULTITENANCY_ENABLED is true and TENANTS_CONFIG_MODULE is not set'
        );
      });

      test('should not require TENANTS_CONNECTION_CONFIG when MULTITENANCY_ENABLED is false', () => {
        process.env.MULTITENANCY_ENABLED = 'false';
        delete process.env.TENANTS_CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should pass when OdsInstances entries have valid ConnectionString', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          tenant1: {
            adminConnection: 'host=localhost',
            OdsInstances: {
              inst1: { ConnectionString: 'host=db1' }
            }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should pass when OdsInstances entries have valid ConnectionString and ContextValueByKey', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          tenant1: {
            adminConnection: 'host=localhost',
            OdsInstances: {
              inst1: { ConnectionString: 'host=db1', ContextValueByKey: { schoolYear: '2024' } }
            }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should fail when an OdsInstances entry is missing ConnectionString', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          tenant1: {
            adminConnection: 'host=localhost',
            OdsInstances: { inst1: {} }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("OdsInstances['inst1'] must have a non-empty ConnectionString"))).toBe(true);
      });

      test('should fail when an OdsInstances entry has an empty ConnectionString', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          tenant1: {
            adminConnection: 'host=localhost',
            OdsInstances: { inst1: { ConnectionString: '   ' } }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("OdsInstances['inst1'] must have a non-empty ConnectionString"))).toBe(true);
      });

      test('should fail when an OdsInstances entry is not an object', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          tenant1: {
            adminConnection: 'host=localhost',
            OdsInstances: { inst1: 'not-an-object' }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("OdsInstances['inst1'] must be an object"))).toBe(true);
      });

      test('should fail when an OdsInstances entry has ContextValueByKey that is not an object', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          tenant1: {
            adminConnection: 'host=localhost',
            OdsInstances: { inst1: { ConnectionString: 'host=db1', ContextValueByKey: 'invalid' } }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("OdsInstances['inst1'].ContextValueByKey must be an object if provided"))).toBe(true);
      });

      test('should fail when an OdsInstances entry has ContextValueByKey that is an array', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          tenant1: {
            adminConnection: 'host=localhost',
            OdsInstances: { inst1: { ConnectionString: 'host=db1', ContextValueByKey: [] } }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("OdsInstances['inst1'].ContextValueByKey must be an object if provided"))).toBe(true);
      });

      test('should include tenant key in error message for invalid OdsInstances entry', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = JSON.stringify({
          acmeCorp: {
            adminConnection: 'host=localhost',
            OdsInstances: { primary: {} }
          }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("tenant 'acmeCorp'") && e.includes("OdsInstances['primary']"))).toBe(true);
      });
    });

    describe('ODS_INSTANCES validation (single-tenant)', () => {
      test('should pass when ODS_INSTANCES is not set', () => {
        delete process.env.ODS_INSTANCES;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should fail when ODS_INSTANCES is not valid JSON', () => {
        process.env.ODS_INSTANCES = '{invalidJson:';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('ODS_INSTANCES must be valid JSON');
      });

      test('should fail when ODS_INSTANCES is an empty object', () => {
        process.env.ODS_INSTANCES = '{}';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('ODS_INSTANCES must be a non-empty JSON object mapping instance IDs to instance configurations');
      });

      test('should fail when ODS_INSTANCES is an array', () => {
        process.env.ODS_INSTANCES = '[]';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('ODS_INSTANCES must be a non-empty JSON object mapping instance IDs to instance configurations');
      });

      test('should pass when ODS_INSTANCES entries have valid ConnectionString', () => {
        process.env.ODS_INSTANCES = JSON.stringify({
          inst1: { ConnectionString: 'host=db1' }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should pass when ODS_INSTANCES entries have valid ConnectionString and ContextValueByKey', () => {
        process.env.ODS_INSTANCES = JSON.stringify({
          inst1: { ConnectionString: 'host=db1', ContextValueByKey: { schoolYear: '2024' } }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should fail when an ODS_INSTANCES entry is missing ConnectionString', () => {
        process.env.ODS_INSTANCES = JSON.stringify({ inst1: {} });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("ODS_INSTANCES['inst1'] must have a non-empty ConnectionString"))).toBe(true);
      });

      test('should fail when an ODS_INSTANCES entry has an empty ConnectionString', () => {
        process.env.ODS_INSTANCES = JSON.stringify({ inst1: { ConnectionString: '' } });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("ODS_INSTANCES['inst1'] must have a non-empty ConnectionString"))).toBe(true);
      });

      test('should fail when an ODS_INSTANCES entry is not an object', () => {
        process.env.ODS_INSTANCES = JSON.stringify({ inst1: 'not-an-object' });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("ODS_INSTANCES['inst1'] must be an object"))).toBe(true);
      });

      test('should fail when an ODS_INSTANCES entry has ContextValueByKey that is not an object', () => {
        process.env.ODS_INSTANCES = JSON.stringify({ inst1: { ConnectionString: 'host=db1', ContextValueByKey: 'invalid' } });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("ODS_INSTANCES['inst1'].ContextValueByKey must be an object if provided"))).toBe(true);
      });

      test('should fail when an ODS_INSTANCES entry has ContextValueByKey that is an array', () => {
        process.env.ODS_INSTANCES = JSON.stringify({ inst1: { ConnectionString: 'host=db1', ContextValueByKey: [] } });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("ODS_INSTANCES['inst1'].ContextValueByKey must be an object if provided"))).toBe(true);
      });

      test('should report errors for multiple invalid instances', () => {
        process.env.ODS_INSTANCES = JSON.stringify({
          inst1: {},
          inst2: { ConnectionString: '' }
        });
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.some(e => e.includes("ODS_INSTANCES['inst1']"))).toBe(true);
        expect(result.errors.some(e => e.includes("ODS_INSTANCES['inst2']"))).toBe(true);
      });

      test('should not validate ODS_INSTANCES when MULTITENANCY_ENABLED is true', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONNECTION_CONFIG = '{"tenant1": {"adminConnection": "test"}}';
        process.env.ODS_INSTANCES = JSON.stringify({ inst1: {} });
        const result = validateEnvironmentVariables();
        // ODS_INSTANCES errors should not appear (multi-tenancy path skips this check)
        expect(result.errors.some(e => e.includes('ODS_INSTANCES['))).toBe(false);
      });
    });

    describe('TENANTS_CONFIG_MODULE (multi-tenancy)', () => {
      test('should pass when TENANTS_CONFIG_MODULE is set without TENANTS_CONNECTION_CONFIG', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONFIG_MODULE = './plugins/tenants-config.js';
        process.env.DB_TYPE = 'postgres';
        delete process.env.TENANTS_CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should fail when TENANTS_CONFIG_MODULE is unset and TENANTS_CONNECTION_CONFIG is missing', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        delete process.env.TENANTS_CONFIG_MODULE;
        process.env.DB_TYPE = 'postgres';
        delete process.env.TENANTS_CONNECTION_CONFIG;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain(
          'TENANTS_CONNECTION_CONFIG must not be empty when MULTITENANCY_ENABLED is true and TENANTS_CONFIG_MODULE is not set'
        );
      });

      test('obsolete TENANTS_CONFIG_SOURCE values do not fail validation when JSON config is valid', () => {
        process.env.MULTITENANCY_ENABLED = 'true';
        process.env.TENANTS_CONFIG_SOURCE = 'redis';
        delete process.env.TENANTS_CONFIG_MODULE;
        process.env.TENANTS_CONNECTION_CONFIG = '{"t":{"adminConnection":"host=x"}}';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });
    });

    describe('TLS configuration validation (HTTPS)', () => {
      test('should fail if TLS_KEY_PATH is not set when ENABLE_HTTPS is true', () => {
        process.env.ENABLE_HTTPS = 'true';
        delete process.env.TLS_KEY_PATH;
        process.env.TLS_CERT_PATH = './certs/tls.crt';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('TLS_KEY_PATH must not be empty when ENABLE_HTTPS is true');
      });

      test('should fail if TLS_KEY_PATH is empty when ENABLE_HTTPS is true', () => {
        process.env.ENABLE_HTTPS = 'true';
        process.env.TLS_KEY_PATH = '';
        process.env.TLS_CERT_PATH = './certs/tls.crt';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('TLS_KEY_PATH must not be empty when ENABLE_HTTPS is true');
      });

      test('should fail if TLS_CERT_PATH is not set when ENABLE_HTTPS is true', () => {
        process.env.ENABLE_HTTPS = 'true';
        process.env.TLS_KEY_PATH = './certs/tls.key';
        delete process.env.TLS_CERT_PATH;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('TLS_CERT_PATH must not be empty when ENABLE_HTTPS is true');
      });

      test('should fail if TLS_CERT_PATH is empty when ENABLE_HTTPS is true', () => {
        process.env.ENABLE_HTTPS = 'true';
        process.env.TLS_KEY_PATH = './certs/tls.key';
        process.env.TLS_CERT_PATH = '';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('TLS_CERT_PATH must not be empty when ENABLE_HTTPS is true');
      });

      test('should fail if both TLS_KEY_PATH and TLS_CERT_PATH are not set when ENABLE_HTTPS is true', () => {
        process.env.ENABLE_HTTPS = 'true';
        delete process.env.TLS_KEY_PATH;
        delete process.env.TLS_CERT_PATH;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors).toContain('TLS_KEY_PATH must not be empty when ENABLE_HTTPS is true');
        expect(result.errors).toContain('TLS_CERT_PATH must not be empty when ENABLE_HTTPS is true');
      });

      test('should not require TLS paths when ENABLE_HTTPS is false', () => {
        process.env.ENABLE_HTTPS = 'false';
        delete process.env.TLS_KEY_PATH;
        delete process.env.TLS_CERT_PATH;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should not require TLS paths when ENABLE_HTTPS is not set', () => {
        delete process.env.ENABLE_HTTPS;
        delete process.env.TLS_KEY_PATH;
        delete process.env.TLS_CERT_PATH;
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });

      test('should pass when ENABLE_HTTPS is true and both TLS paths are set', () => {
        process.env.ENABLE_HTTPS = 'true';
        process.env.TLS_KEY_PATH = './certs/tls.key';
        process.env.TLS_CERT_PATH = './certs/tls.crt';
        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(true);
      });
    });

    describe('multiple validation errors', () => {
      test('should return all validation errors when multiple fields are invalid', () => {
        delete process.env.PORT;
        delete process.env.DB_TYPE;
        delete process.env.OAUTH2_AUDIENCE;
        process.env.OAUTH2_TOKENSIGNINGALG = 'HS256';
        process.env.ENABLE_HTTPS = 'true';
        delete process.env.TLS_KEY_PATH;

        const result = validateEnvironmentVariables();
        expect(result.isValid).toBe(false);
        expect(result.errors.length).toBeGreaterThanOrEqual(4); // PORT is now optional
        expect(result.errors).not.toContain(expect.stringMatching(/PORT/));
        expect(result.errors).toContain('DB_TYPE must not be empty');
        expect(result.errors).toContain('OAUTH2_AUDIENCE must not be empty');
        expect(result.errors).toContain('OAUTH2_TOKENSIGNINGALG must be "RS256"');
        expect(result.errors).toContain('TLS_KEY_PATH must not be empty when ENABLE_HTTPS is true');
      });
    });
  });

  describe('validateAndExit', () => {
    test('should not exit when validation passes', async () => {
      const { logger } = await import('../../src/utils/logger.js');
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {});
      const mockLoggerInfo = jest.spyOn(logger, 'info').mockImplementation(() => {});
      const mockLoggerFatal = jest.spyOn(logger, 'fatal').mockImplementation(() => {});

      validateAndExit();

      expect(mockExit).not.toHaveBeenCalled();
      expect(mockLoggerInfo).toHaveBeenCalledWith('Environment variable validation passed');
      expect(mockLoggerFatal).not.toHaveBeenCalled();

      mockExit.mockRestore();
      mockLoggerInfo.mockRestore();
      mockLoggerFatal.mockRestore();
    });

    test('should warn once when MAX_PAGE_SIZE is above the recommended maximum', async () => {
      process.env.MAX_PAGE_SIZE = '500000';

      const { logger } = await import('../../src/utils/logger.js');
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {});
      jest.spyOn(logger, 'info').mockImplementation(() => {});
      const mockLoggerWarn = jest.spyOn(logger, 'warn').mockImplementation(() => {});

      validateAndExit();

      expect(mockExit).not.toHaveBeenCalled();
      expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        `MAX_PAGE_SIZE is set to 500000, above the recommended ${RECOMMENDED_MAX_PAGE_SIZE}. ` +
        'Clients can request pages up to this size; large pages increase memory use and ' +
        'response size and may exceed DB_REQUEST_TIMEOUT.'
      );
    });

    test.each([undefined, '500', String(RECOMMENDED_MAX_PAGE_SIZE)])(
      'should not warn when MAX_PAGE_SIZE is %s',
      async (value) => {
        if (value !== undefined) {
          process.env.MAX_PAGE_SIZE = value;
        }

        const { logger } = await import('../../src/utils/logger.js');
        jest.spyOn(process, 'exit').mockImplementation(() => {});
        jest.spyOn(logger, 'info').mockImplementation(() => {});
        const mockLoggerWarn = jest.spyOn(logger, 'warn').mockImplementation(() => {});

        validateAndExit();

        expect(mockLoggerWarn).not.toHaveBeenCalled();
      }
    );

    test('should exit with code 1 when validation fails', async () => {
      delete process.env.PORT;
      delete process.env.DB_TYPE;

      const { logger } = await import('../../src/utils/logger.js');
      const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {});
      const mockLoggerFatal = jest.spyOn(logger, 'fatal').mockImplementation(() => {});

      validateAndExit();

      expect(mockExit).toHaveBeenCalledWith(1);
      expect(mockLoggerFatal).toHaveBeenCalled();

      // Verify error message format
      const fatalCall = mockLoggerFatal.mock.calls[0];
      const errorMessages = [fatalCall[1], ...fatalCall[0].errors].join(' ');
      expect(errorMessages).toContain('Environment variable validation failed');
      // PORT is now optional, so should not be in errors
      expect(errorMessages.includes('PORT')).toBe(false);
      expect(errorMessages).toContain('DB_TYPE must not be empty');

      mockExit.mockRestore();
      mockLoggerFatal.mockRestore();
    });
  });
});
