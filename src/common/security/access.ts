import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

export interface RequestUser {
  id?: string;
  sub?: string;
  roles?: string[];
}

export function getUserId(user?: RequestUser | null): string {
  const id = user?.id ?? user?.sub;
  if (!id) {
    throw new UnauthorizedException();
  }
  return id;
}

// Role names are compared case-insensitively everywhere.
export function hasRole(
  user: RequestUser | null | undefined,
  ...roles: string[]
): boolean {
  const owned = (Array.isArray(user?.roles) ? user.roles : []).map((r) =>
    String(r).toUpperCase()
  );
  return roles.some((r) => owned.includes(r.toUpperCase()));
}

export function isAdmin(user?: RequestUser | null): boolean {
  return hasRole(user, 'ADMIN');
}

/**
 * Allows the request only when the caller is an admin or one of the owners.
 * Returns the caller id.
 */
export function assertOwnerOrAdmin(
  user: RequestUser | null | undefined,
  ownerIds: string | null | undefined | Array<string | null | undefined>,
  message = 'You do not have permission to access this resource'
): string {
  const id = getUserId(user);
  const owners = Array.isArray(ownerIds) ? ownerIds : [ownerIds];
  if (!isAdmin(user) && !owners.some((o) => !!o && o === id)) {
    throw new ForbiddenException(message);
  }
  return id;
}
