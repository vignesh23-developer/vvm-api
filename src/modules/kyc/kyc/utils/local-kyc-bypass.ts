import { ConfigService } from '@nestjs/config';

/**
 * Returns true only when ALL local development KYC bypass conditions hold:
 * - NODE_ENV === 'development'
 * - LOCAL_KYC_BYPASS === 'true'
 * - DB_HOST is 'localhost' or '127.0.0.1'
 * - DB_NAME === 'vvm_dev'
 *
 * Fails closed whenever ConfigService is unavailable or any condition differs.
 */
export function isLocalKycBypassEnabled(configService?: ConfigService): boolean {
  if (!configService) {
    return false;
  }

  const nodeEnv = (configService.get<string>('NODE_ENV') ?? '').trim();
  const bypassFlag = String(
    configService.get<string | boolean>('LOCAL_KYC_BYPASS') ?? ''
  )
    .trim()
    .toLowerCase();
  const dbHost = (configService.get<string>('DB_HOST') ?? '')
    .trim()
    .toLowerCase();
  const dbName = (configService.get<string>('DB_NAME') ?? '').trim();

  return (
    nodeEnv === 'development' &&
    bypassFlag === 'true' &&
    (dbHost === 'localhost' || dbHost === '127.0.0.1') &&
    dbName === 'vvm_dev'
  );
}
