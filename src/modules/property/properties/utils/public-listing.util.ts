import { And, Equal, FindOptionsWhere, In } from 'typeorm';
import { isAdmin, RequestUser } from '../../../../common/security/access';
import { Property } from '../../entities/properties.entity';
import { isInstagramUrl } from '../../property-media/utils/external-video-url';

// Selling or renting out unpublishes a listing, but its page stays reachable
const CLOSED_STATUSES = ['SOLD', 'RENTED'];

/** Columns needed by isPublicListing and canViewListing. */
export const VISIBILITY_COLUMNS = [
  'id',
  'owner_id',
  'status',
  'approval_status',
  'is_published',
  'is_active',
  'admin_visibility'
] as const satisfies readonly (keyof Property)[];

type Visibility = Pick<Property, (typeof VISIBILITY_COLUMNS)[number]>;

/** Nothing is public before an admin has approved it. */
export function isPublicListing(p: Visibility): boolean {
  return (
    p.approval_status === 'APPROVED' &&
    p.is_active &&
    p.admin_visibility &&
    (p.is_published || CLOSED_STATUSES.includes(p.status))
  );
}

export function canViewListing(
  p: Visibility,
  viewer?: RequestUser | null
): boolean {
  const viewerId = viewer?.id ?? viewer?.sub;
  return (
    isPublicListing(p) ||
    isAdmin(viewer) ||
    (!!viewerId && viewerId === p.owner_id)
  );
}

/** The rule of isPublicListing as a query, on top of plain `base` filters. */
export function publicListingWhere(
  base: { status?: string; approval_status?: string; [column: string]: any } = {}
): FindOptionsWhere<Property>[] {
  const where = {
    ...base,
    approval_status: base.approval_status
      ? And(Equal(base.approval_status), Equal('APPROVED'))
      : 'APPROVED',
    is_active: true,
    admin_visibility: true
  };
  return [
    { ...where, is_published: true },
    {
      ...where,
      status: base.status
        ? And(Equal(base.status), In(CLOSED_STATUSES))
        : In(CLOSED_STATUSES)
    }
  ] as FindOptionsWhere<Property>[];
}

const maskValue = (value?: string | null, lower = false) => {
  const text = value?.trim();
  if (!text) return value;
  const start = text.slice(0, 2);
  return `${lower ? start.toLowerCase() : start}xxxxxxxx`;
};

/**
 * Contact details and Instagram links stay locked until the buyer enquires
 * (see PropertyService.findOne). Every list or search that returns other
 * people's properties has to apply the same lock, or it becomes the way round.
 */
export function lockContactDetails<T extends object>(listing: T): T {
  const p = listing as any;
  const locked: any = {
    ...p,
    contact_name: maskValue(p.contact_name, true),
    contact_phone: maskValue(p.contact_phone),
    contact_email: maskValue(p.contact_email)
  };
  if (Array.isArray(p.media)) {
    const open = p.media.filter((m: any) => !isInstagramUrl(m?.url));
    locked.media = open;
    locked.has_instagram_reel = open.length !== p.media.length;
  }
  return locked;
}
