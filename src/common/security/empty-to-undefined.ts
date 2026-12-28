import { Transform } from 'class-transformer';

/** Forms send untouched optional fields as ''; treat them as not given. */
export const EmptyToUndefined = () =>
  Transform(({ value }) => (value === '' ? undefined : value));
