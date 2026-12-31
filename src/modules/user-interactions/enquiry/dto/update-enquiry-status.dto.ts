import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty } from 'class-validator';
import { EnquiryStatus } from '../enums/enquiry-status.enum';

export class UpdateEnquiryStatusDto {
  @ApiProperty({
    description: 'Updated enquiry status',
    enum: EnquiryStatus,
    example: EnquiryStatus.ATTEMPT_CALL,
  })
  @IsNotEmpty({ message: 'Status is required' })
  @IsEnum(EnquiryStatus, {
    message:
      'Status must be one of: NEW_LEAD, ATTEMPT_CALL, FOLLOW_UP, NOT_INTERESTED, OTHER',
  })
  status: EnquiryStatus;
}
