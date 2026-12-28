import { And, Equal, FindOptionsWhere, In } from 'typeorm';
import { isAdmin, RequestUser } from '../../../../common/security/access';
import { Ad } from '../../entities/ad.entity';

// Selling or reserving unpublishes an ad, but its page stays reachable
const CLOSED_STATUSES = ['SOLD', 'RESERVED'];

/** Columns needed by isPublicAd and canViewAd. */
export const AD_VISIBILITY_COLUMNS = [
  'id',
  'owner_id',
  'status',
  'approval_status',
  'is_published',
  'is_active'
] as const satisfies readonly (keyof Ad)[];

type Visibility = Pick<Ad, (typeof AD_VISIBILITY_COLUMNS)[number]>;

/** Nothing is public before an admin has approved it. */
export function isPublicAd(ad: Visibility): boolean {
  return (
    ad.approval_status === 'APPROVED' &&
    ad.is_active &&
    (ad.is_published || CLOSED_STATUSES.includes(ad.status))
  );
}

export function canViewAd(ad: Visibility, viewer?: RequestUser | null): boolean {
  const viewerId = viewer?.id ?? viewer?.sub;
  return (
    isPublicAd(ad) || isAdmin(viewer) || (!!viewerId && viewerId === ad.owner_id)
  );
}

/** The rule of isPublicAd as a query, on top of plain `base` filters. */
export function publicAdWhere(
  base: { status?: string; approval_status?: string; [column: string]: any } = {}
): FindOptionsWhere<Ad>[] {
  const where = {
    ...base,
    approval_status: base.approval_status
      ? And(Equal(base.approval_status), Equal('APPROVED'))
      : 'APPROVED',
    is_active: true
  };
  return [
    { ...where, is_published: true },
    {
      ...where,
      status: base.status
        ? And(Equal(base.status), In(CLOSED_STATUSES))
        : In(CLOSED_STATUSES)
    }
  ] as FindOptionsWhere<Ad>[];
}
