import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches
} from 'class-validator';
import { OtpType } from '../../../shared/enums/otp-type.enum';

const DEFAULT_OTP_TYPES: OtpType[] = [OtpType.WHATSAPP_OTP];
const REGISTRATION_OTP_TYPES: OtpType[] = [OtpType.WHATSAPP_OTP, OtpType.SMS_OTP];

export class SendRegistrationOtpDto {
  @ApiProperty({
    description: 'User phone number',
    example: '+1234567890'
  })
  @IsString({ message: 'Phone number must be a string' })
  @IsNotEmpty({ message: 'Phone number is required' })
  @Matches(/^\+?[1-9]\d{1,14}$/, { message: 'Please provide a valid phone number' })
  phoneNumber: string;

  @ApiPropertyOptional({
    description: 'OTP delivery channels',
    enum: REGISTRATION_OTP_TYPES,
    enumName: 'OtpType',
    isArray: true,
    example: DEFAULT_OTP_TYPES,
    default: DEFAULT_OTP_TYPES
  })
  @IsOptional()
  @IsArray({ message: 'otpTypes must be an array of OtpType values' })
  @ArrayNotEmpty({ message: 'otpTypes must contain at least one item' })
  @IsIn(REGISTRATION_OTP_TYPES, {
    each: true,
    message: 'Each OTP type must be either whatsapp_otp or sms_otp'
  })
  otpTypes?: OtpType[] = DEFAULT_OTP_TYPES;
}
