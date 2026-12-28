import type { User } from '../../modules/users/entities/user.entity';

/**
 * What the owner of a listing may see of a person who contacted them. A plain
 * object, so the response sanitizer keeps the contact fields.
 */
export function toContactUser(user?: User | null) {
  if (!user) return null;
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phoneNumber: user.phoneNumber,
    profilePicture: user.profilePicture
  };
}
