/**
 * Runs before anything is imported. Every external service is switched off or
 * given a dummy value, and the database must be a local one named "*test*", so
 * the suite can never touch real data. See test/README.md.
 */
const host = process.env.TEST_DB_HOST ?? '127.0.0.1';
const base = process.env.TEST_DB_NAME ?? 'vvm_test';
if (!['127.0.0.1', 'localhost', '::1'].includes(host) || !/test/i.test(base)) {
  throw new Error('e2e tests run only on a local database with "test" in its name');
}

Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_HOST: host,
  DB_PORT: process.env.TEST_DB_PORT ?? '5432',
  DB_USER: process.env.TEST_DB_USER ?? 'postgres',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? '',
  DB_NAME: `${base}_${process.env.JEST_WORKER_ID ?? '1'}`, // parallel files
  DB_SSL: 'false',
  DB_LOGGING: 'false',
  DB_SYNCHRONIZE: 'true',
  JWT_SECRET: 'e2e-only-jwt-secret-value',
  PUBLIC_TOKEN_SECRET: 'e2e-only-public-token-secret',
  OAUTH_STATE_SECRET: 'ab'.repeat(32),
  GOOGLE_CLIENT_ID: 'e2e-client',
  GOOGLE_CLIENT_SECRET: 'e2e',
  GOOGLE_REDIRECT_URI: 'https://api.example.test/login/google/callback',
  FRONTEND_URL: 'https://app.example.test',
  CORS_ORIGINS: 'https://admin.example.test',
  KYC_REDIRECT_PREFIXES: '',
  TRUST_PROXY: '1', // lets each request use its own IP, see support/app.ts
  RAZORPAY_KEY_ID: 'rzp_test_e2e',
  RAZORPAY_KEY_SECRET: 'e2e-razorpay-secret',
  RAZORPAY_WEBHOOK_SECRET: 'e2e-webhook-secret',
  SUREPASS_API_KEY: 'e2e',
  AWS_S3_BUCKET: 'e2e-bucket',
  AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: 'e2e',
  AWS_SECRET_ACCESS_KEY: 'e2e',
  REDIS_HOST: process.env.TEST_REDIS_HOST ?? '127.0.0.1',
  REDIS_PORT: process.env.TEST_REDIS_PORT ?? '6379',
  REDIS_PASSWORD: '',
  ELASTICSEARCH_NODE: 'http://127.0.0.1:1',
  ELASTICSEARCH_MAX_RETRIES: '0',
  ELASTICSEARCH_ENABLED: '', // env values are strings; only '' is falsy
  ELASTICSEARCH_AUTO_INIT: '',
  EMAIL_SMTP_HOST: '',
  EMAIL_SMTP_USER: '',
  EMAIL_SMTP_PASSWORD: '',
  FAST2SMS_API_TOKEN: '',
  WHATSAPP_ENABLED: 'false',
  WHATSAPP_API_TOKEN: '',
  FIREBASE_PROJECT_ID: '',
  FIREBASE_CLIENT_EMAIL: '',
  FIREBASE_PRIVATE_KEY: '',
  OPENAI_API_KEY: ''
});
