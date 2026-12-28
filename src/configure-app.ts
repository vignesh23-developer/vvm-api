import { Logger, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  allowedOrigins,
  buildCorsOptions,
  parseTrustProxy,
  securityHeaders
} from './common/security/http-security';

/** Everything between the client and the controllers; shared with e2e tests. */
export function configureApp(app: NestExpressApplication): void {
  const logger = new Logger('Bootstrap');

  // Needed for the real client IP (rate limits, login history)
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  app.set('trust proxy', trustProxy);
  if (process.env.NODE_ENV === 'production') {
    if (trustProxy === false) {
      logger.warn('TRUST_PROXY is not set: behind a proxy, all clients share one rate limit');
    }
    if (allowedOrigins().length === 0) {
      logger.error('CORS_ORIGINS and FRONTEND_URL are empty: browsers will be blocked');
    }
  }

  // Security headers
  app.use(securityHeaders());

  // CORS: configured origins only
  app.enableCors(buildCorsOptions());

  // Enable validation pipe globally with recommended options
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
      transformOptions: { enableImplicitConversion: true }
    })
  );
}
