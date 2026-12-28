import { StreamableFile } from '@nestjs/common';
import { isAdmin, RequestUser } from './access';
import { User } from '../../modules/users/entities/user.entity';

// Never leaves the API, whoever is asking.
const SECRET_KEYS = new Set([
  'password',
  'passwordHash',
  'refreshTokenHash',
  'surepassToken'
]);

// What anyone else may see of a user account nested in a response.
const PUBLIC_USER_KEYS = [
  'id',
  'firstName',
  'lastName',
  'profilePicture',
  'isKycVerified',
  'createdAt'
];

// Who filed a report: visible to admins and to the reporter only.
const REPORTER_KEYS = new Set([
  'reporter',
  'reporter_id',
  'reported_by',
  'reported_by_id'
]);

/**
 * Removes secrets from a response body. User entities are additionally reduced
 * to public fields unless the viewer is that user or an admin. Services that
 * must share contact details do so explicitly, by mapping to a plain object.
 */
export function sanitizeResponse<T>(value: T, viewer?: RequestUser | null): T {
  return walk(value, viewer, new WeakMap()) as T;
}

function walk(
  value: unknown,
  viewer: RequestUser | null | undefined,
  seen: WeakMap<object, unknown>
): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (
    value instanceof Date ||
    value instanceof StreamableFile ||
    value instanceof Map ||
    value instanceof Set ||
    ArrayBuffer.isView(value) ||
    typeof (value as any).pipe === 'function' ||
    typeof (value as any).toJSON === 'function'
  ) {
    return value;
  }
  if (seen.has(value)) return seen.get(value);

  if (Array.isArray(value)) {
    const list: unknown[] = [];
    seen.set(value, list);
    for (const item of value) list.push(walk(item, viewer, seen));
    return list;
  }

  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  seen.set(value, out);

  const viewerId = viewer?.id ?? viewer?.sub;
  const restrictUser =
    value instanceof User &&
    !isAdmin(viewer) &&
    (!viewerId || viewerId !== value.id);
  const keys = restrictUser
    ? PUBLIC_USER_KEYS.filter((k) => k in source)
    : Object.keys(source);

  for (const key of keys) {
    if (SECRET_KEYS.has(key)) continue;
    const item = source[key];
    if (REPORTER_KEYS.has(key) && !isAdmin(viewer)) {
      const id = item && typeof item === 'object' ? (item as any).id : item;
      if (!viewerId || id !== viewerId) {
        out[key] = null;
        continue;
      }
    }
    out[key] = walk(item, viewer, seen);
  }
  return out;
}
