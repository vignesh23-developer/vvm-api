import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';

// Load env file based on NODE_ENV
const envFile = process.env.NODE_ENV === 'qa'
  ? '.env.qa'
  : process.env.NODE_ENV === 'production'
    ? '.env.production'
    : '.env.development';

dotenv.config({ path: path.resolve(process.cwd(), envFile) });

const isTruthy = (v: unknown) => {
  if (typeof v !== 'string') return false;
  return ['1', 'true', 'yes', 'y', 'on'].includes(v.trim().toLowerCase());
};

const dbHost = process.env.DB_HOST || '';
const isLocalHost =
  dbHost === 'localhost' ||
  dbHost === '127.0.0.1' ||
  dbHost === '::1' ||
  dbHost.endsWith('.local');

// Enable SSL only when explicitly requested (DB_SSL=true) or in QA/Production by default.
// Some Postgres instances (often local/dev) do not support SSL at all.
const shouldUseSsl =
  isTruthy(process.env.DB_SSL) ||
  (process.env.NODE_ENV === 'qa' || process.env.NODE_ENV === 'production');

const isDeployed =
  process.env.NODE_ENV === 'qa' || process.env.NODE_ENV === 'production';

// The server certificate is verified. For a private CA (e.g. the RDS bundle)
// set DB_SSL_CA to a PEM string or file path. DB_SSL_REJECT_UNAUTHORIZED=false
// is a temporary way out and leaves the connection open to interception.
const buildSsl = () => {
  const ca = process.env.DB_SSL_CA?.trim();
  return {
    rejectUnauthorized:
      process.env.DB_SSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() !== 'false',
    ...(ca
      ? {
          ca: ca.startsWith('-----BEGIN')
            ? ca.replace(/\\n/g, '\n')
            : fs.readFileSync(ca, 'utf8')
        }
      : {})
  };
};

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  migrations: [path.join(__dirname, '..', 'migrations', '*{.ts,.js}')],
  entities: [path.join(__dirname, '..', '**', '*.entity.{js,ts}')],
  // Schema changes go through migrations. Opt-in for a local database only.
  synchronize: !isDeployed && isLocalHost && isTruthy(process.env.DB_SYNCHRONIZE),
  // Query logs contain parameter values (personal data)
  logging: !isDeployed && isTruthy(process.env.DB_LOGGING) ? true : ['error'],
  migrationsRun: false,
  dropSchema: false,
  ssl: shouldUseSsl && !isLocalHost ? buildSsl() : false,
});