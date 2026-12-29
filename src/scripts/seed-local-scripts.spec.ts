import { describe, expect, it } from '@jest/globals';
import { assertLocalDevelopment as assertAdminLocal } from './seed-local-admin';
import { assertLocalDevelopment as assertMasterLocal } from './seed-local-master-data';

describe('Local seeder environment guards', () => {
  const scripts = [
    { name: 'seed-local-admin', assertFn: assertAdminLocal },
    { name: 'seed-local-master-data', assertFn: assertMasterLocal },
  ];

  for (const { name, assertFn } of scripts) {
    describe(name, () => {
      it('allows NODE_ENV=development, local DB_HOST (localhost, 127.0.0.1, ::1), and DB_NAME=vvm_dev', () => {
        for (const host of ['localhost', '127.0.0.1', '::1']) {
          expect(() =>
            assertFn({
              NODE_ENV: 'development',
              DB_HOST: host,
              DB_NAME: 'vvm_dev',
            }),
          ).not.toThrow();
        }
      });

      it('rejects missing, qa, or production NODE_ENV', () => {
        for (const nodeEnv of [undefined, '', 'qa', 'production']) {
          expect(() =>
            assertFn({
              ...(nodeEnv !== undefined ? { NODE_ENV: nodeEnv } : {}),
              DB_HOST: '127.0.0.1',
              DB_NAME: 'vvm_dev',
            }),
          ).toThrow(/NODE_ENV must be "development"/);
        }
      });

      it('rejects non-local or missing DB_HOST', () => {
        for (const dbHost of [undefined, '', 'db.prod.internal']) {
          expect(() =>
            assertFn({
              NODE_ENV: 'development',
              ...(dbHost !== undefined ? { DB_HOST: dbHost } : {}),
              DB_NAME: 'vvm_dev',
            }),
          ).toThrow(/DB_HOST must be a local host/);
        }
      });

      it('rejects non-vvm_dev or missing DB_NAME', () => {
        for (const dbName of [undefined, '', 'vvm_prod', 'vvm_qa']) {
          expect(() =>
            assertFn({
              NODE_ENV: 'development',
              DB_HOST: '127.0.0.1',
              ...(dbName !== undefined ? { DB_NAME: dbName } : {}),
            }),
          ).toThrow(/DB_NAME must be "vvm_dev"/);
        }
      });
    });
  }
});
