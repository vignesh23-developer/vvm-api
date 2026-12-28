import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * The rule for every password a user chooses: signup, reset and change.
 * Not for login, or people with an older, weaker password are locked out.
 * The upper limit also keeps the input below the 72 bytes bcrypt looks at.
 */
export function IsNewPassword() {
  return applyDecorators(
    IsString({ message: 'Password must be a string' }),
    MinLength(8, { message: 'Password must be at least 8 characters' }),
    MaxLength(50, { message: 'Password must not exceed 50 characters' }),
    Matches(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]+$/,
      {
        message:
          'Password must contain uppercase, lowercase, number, and special character (@$!%*?&)'
      }
    )
  );
}
