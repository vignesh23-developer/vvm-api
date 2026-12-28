import { BadRequestException } from '@nestjs/common';
import { allowedOrigins } from './http-security';

/**
 * Accepts only redirect targets on our own front ends (CORS_ORIGINS and
 * FRONTEND_URL), or starting with an entry of KYC_REDIRECT_PREFIXES, which
 * exists for app deep links such as "myapp://kyc".
 */
export function assertAllowedRedirect(
  value: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): void {
  if (!value) return;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException('Invalid redirect URL');
  }
  if (url.username || url.password) {
    throw new BadRequestException('Invalid redirect URL');
  }

  const isWeb = url.protocol === 'https:' || url.protocol === 'http:';
  if (isWeb) {
    const isDev = (env.NODE_ENV || 'development') === 'development';
    if (allowedOrigins(env).includes(url.origin)) return;
    if (isDev && ['localhost', '127.0.0.1'].includes(url.hostname)) return;
  } else {
    const prefixes = (env.KYC_REDIRECT_PREFIXES ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p && !/^(https?|javascript|data|file|vbscript):/i.test(p));
    if (prefixes.some((p) => value.startsWith(p))) return;
  }
  throw new BadRequestException('Redirect URL is not allowed');
}
