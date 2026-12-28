import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { DeviceType } from '../../../shared/enums/device-type.enum';

export class DeviceInfoDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toLowerCase() || undefined : value
  )
  @IsEnum(DeviceType)
  @ApiProperty({
    enum: DeviceType,
    required: false,
    description: 'Device type (web or mobile)',
    example: DeviceType.WEB,
  })
  deviceType?: DeviceType;

  @IsOptional()
  @IsString()
  @ApiProperty({
    required: false,
    description: 'Device identifier',
    example: 'ios:abcd-1234-efgh-5678',
  })
  deviceId?: string;

  @IsOptional()
  @IsString()
  @ApiProperty({
    required: false,
    description: 'Client platform (e.g., ios, android, web)',
    example: 'ios',
  })
  platform?: string;

  @IsOptional()
  @IsString()
  @ApiProperty({
    required: false,
    description: 'Firebase FCM token used for push notifications',
    example: 'fcm:AAAA....',
  })
  firebaseToken?: string;
}
