import { BadRequestException } from '@nestjs/common';

/** Parses an optional numeric query value; rejects anything out of range. */
export function boundedInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException(`Value must be between ${min} and ${max}`);
  }
  return n;
}
