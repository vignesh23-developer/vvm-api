import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { IsNewPassword } from '../../../../common/security/password-policy';


export class UpdatePasswordDto {
  @ApiPropertyOptional({
    description: 'Current password (required only if user already has a password)',
    example: 'OldPassword123!'
  })
  @IsOptional()
  @IsString()
  currentPassword?: string;

  @ApiProperty({
    description: 'New password (min 8 chars, uppercase, lowercase, number, special char)',
    example: 'NewPassword123!'
  })
  @IsNotEmpty({ message: 'New password is required' })
  @IsNewPassword()
  newPassword: string;

  @ApiProperty({
    description: 'Confirm new password',
    example: 'NewPassword123!'
  })
  @IsString()
  @IsNotEmpty({ message: 'Confirm password is required' })
  confirmPassword: string;
}

export class UpdatePasswordResponseDto {
  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: 'Password updated successfully' })
  message: string;
}