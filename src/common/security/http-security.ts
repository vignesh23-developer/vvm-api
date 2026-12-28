import helmet from 'helmet';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { RequestHandler } from 'express';

const toOrigin = (value: string): string | null => {
  try {
    const { origin } = new URL(value.trim());
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
};

/** CORS_ORIGINS (comma separated) plus the origin of FRONTEND_URL. */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = [...(env.CORS_ORIGINS ?? '').split(','), env.FRONTEND_URL ?? ''];
  return [
    ...new Set(raw.map(toOrigin).filter((o): o is string => o !== null))
  ];
}

export function buildCorsOptions(
  env: NodeJS.ProcessEnv = process.env
): CorsOptions {
  const allowed = new Set(allowedOrigins(env));
  const isDev = (env.NODE_ENV || 'development') === 'development';
  const isLocal = (origin: string) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

  return {
    credentials: true,
    origin: (origin, callback) => {
      // No Origin header: native apps, server-to-server, same-origin GET.
      const ok =
        !origin || allowed.has(origin) || (isDev && isLocal(origin));
      callback(null, ok);
    }
  };
}

const COMMON = {
  strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
  xFrameOptions: { action: 'deny' as const },
  referrerPolicy: { policy: 'no-referrer' as const },
  crossOriginOpenerPolicy: { policy: 'same-origin' as const }
};

/** JSON API: nothing may be loaded or framed. Swagger UI needs its own assets. */
export function securityHeaders(): RequestHandler {
  const api = helmet({
    ...COMMON,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"]
      }
    }
  });
  const docs = helmet({
    ...COMMON,
    contentSecurityPolicy: { directives: { frameAncestors: ["'none'"] } }
  });
  return (req, res, next) =>
    (/^\/api(\/|$)/.test(req.path) ? docs : api)(req, res, next);
}

/** TRUST_PROXY: number of proxies in front of the app, or a subnet list. */
export function parseTrustProxy(
  value?: string
): number | string | false {
  const v = value?.trim();
  if (!v || v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  if (v === 'true') {
    // "true" would trust a client-supplied X-Forwarded-For.
    throw new Error('TRUST_PROXY must be a hop count or subnet list');
  }
  return v;
}

export const swaggerEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.SWAGGER_ENABLED !== undefined
    ? env.SWAGGER_ENABLED === 'true'
    : env.NODE_ENV !== 'production';
