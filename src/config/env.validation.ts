import * as Joi from 'joi';

const optional = () => Joi.string().allow('').optional();

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'qa', 'production')
    .default('development'),
  PORT: Joi.number().default(3000),

  // Database
  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().default(5432),
  DB_USER: Joi.string().required(),
  DB_PASSWORD: Joi.string().allow('', null),
  DB_NAME: Joi.string().required(),
  DB_SSL_CA: optional(),
  DB_SSL_REJECT_UNAUTHORIZED: optional(),
  DB_SYNCHRONIZE: optional(),
  DB_LOGGING: optional(),

  // JWT
  JWT_SECRET: Joi.string()
    .min(16)
    .invalid('CHANGE_ME', 'changeme-changeme')
    .required(),

  // Public token
  PUBLIC_TOKEN_SECRET: optional(),

  // Redis cache
  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().default(6379),
  REDIS_PASSWORD: optional(),

  // HTTP
  CORS_ORIGINS: optional(),
  FRONTEND_URL: optional(),
  TRUST_PROXY: optional(),
  SWAGGER_ENABLED: optional(),

  // Google OAuth (32 bytes, hex)
  OAUTH_STATE_SECRET: Joi.string().hex().length(64).allow('').optional(),

  // Razorpay
  RAZORPAY_WEBHOOK_SECRET: optional(),

  // OpenAI
  OPENAI_API_KEY: optional()
});
