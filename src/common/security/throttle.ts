import { applyDecorators } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

// One place for every limit. A second ThrottlerModule.forRoot() silently
// replaces the first, so feature modules must not register their own.
export const THROTTLERS = [
  { name: 'short', ttl: 1_000, limit: 6 },
  { name: 'medium', ttl: 10_000, limit: 40 },
  { name: 'default', ttl: 60_000, limit: 300 }
];

/** The account being targeted, so that rotating IPs does not reset the limit. */
export function accountTracker(req: Record<string, any>): string {
  const { phoneNumber, email } = req.body ?? {};
  if (typeof phoneNumber === 'string' && phoneNumber) {
    return `phone:${phoneNumber.replace(/\D/g, '').slice(-10)}`;
  }
  if (typeof email === 'string' && email) {
    return `email:${email.trim().toLowerCase()}`;
  }
  return `ip:${req.ip}`;
}

/** Credential endpoints: 10 tries per account per 5 min, 60 per IP per min. */
export const AuthThrottle = () =>
  applyDecorators(
    Throttle({
      medium: {
        limit: 10,
        ttl: 300_000,
        getTracker: (req: Record<string, any>) => accountTracker(req)
      },
      default: { limit: 60, ttl: 60_000 }
    })
  );
