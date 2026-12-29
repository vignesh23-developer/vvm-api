import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { RegisterService } from './register.service';
import { ProfileService } from '../../../users/profile/services/profile.service';
import { OtpService } from '../../../shared/services/otp/otp.service';
import { JwtAuthService } from '../../services/jwt-auth.service';
import { User } from '../../../users/entities/user.entity';
import { OtpPurpose } from '../../../shared/enums/otp-purpose.enum';
import { OtpType } from '../../../shared/enums/otp-type.enum';

describe('RegisterService', () => {
  let service: RegisterService;

  const mockProfileService = {
    findByPhoneNumber: jest.fn<ProfileService['findByPhoneNumber']>(),
    findByEmail: jest.fn<ProfileService['findByEmail']>(),
    createWithReferral: jest.fn<ProfileService['createWithReferral']>(),
  };

  const mockOtpService = {
    generateAndSendOtp: jest.fn<OtpService['generateAndSendOtp']>(),
    verifyOtp: jest.fn<OtpService['verifyOtp']>(),
  };

  const mockUserRepository = {
    findOne: jest.fn(),
    save: jest.fn(),
  };

  const mockJwtAuthService = {
    verifyGoogleSignupToken: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RegisterService,
        { provide: ProfileService, useValue: mockProfileService },
        { provide: OtpService, useValue: mockOtpService },
        { provide: getRepositoryToken(User), useValue: mockUserRepository },
        { provide: JwtAuthService, useValue: mockJwtAuthService },
      ],
    }).compile();

    service = module.get<RegisterService>(RegisterService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('sends registration OTP via WhatsApp when WHATSAPP_OTP is selected', async () => {
    mockProfileService.findByPhoneNumber.mockResolvedValue(null);
    mockOtpService.generateAndSendOtp.mockResolvedValue({
      message: 'OTP sent successfully',
    });

    const result = await service.sendRegistrationOtp(
      { phoneNumber: '+1234567890', otpTypes: [OtpType.WHATSAPP_OTP] },
      '127.0.0.1',
      'jest-agent',
    );

    expect(result).toEqual({ message: 'OTP sent successfully' });
    expect(mockOtpService.generateAndSendOtp).toHaveBeenCalledWith(
      '+1234567890',
      null,
      OtpPurpose.REGISTRATION,
      [OtpType.WHATSAPP_OTP],
      undefined,
      '127.0.0.1',
      'jest-agent',
    );
  });

  it('sends registration OTP via SMS when SMS_OTP is selected', async () => {
    mockProfileService.findByPhoneNumber.mockResolvedValue(null);
    mockOtpService.generateAndSendOtp.mockResolvedValue({
      message: 'OTP sent successfully',
    });

    const result = await service.sendRegistrationOtp(
      { phoneNumber: '+1234567890', otpTypes: [OtpType.SMS_OTP] },
      '127.0.0.1',
      'jest-agent',
    );

    expect(result).toEqual({ message: 'OTP sent successfully' });
    expect(mockOtpService.generateAndSendOtp).toHaveBeenCalledWith(
      '+1234567890',
      null,
      OtpPurpose.REGISTRATION,
      [OtpType.SMS_OTP],
      undefined,
      '127.0.0.1',
      'jest-agent',
    );
  });

  it('defaults registration OTP channel to WHATSAPP_OTP when otpTypes is omitted', async () => {
    mockProfileService.findByPhoneNumber.mockResolvedValue(null);
    mockOtpService.generateAndSendOtp.mockResolvedValue({
      message: 'OTP sent successfully',
    });

    await service.sendRegistrationOtp({ phoneNumber: '+1234567890' });

    expect(mockOtpService.generateAndSendOtp).toHaveBeenCalledWith(
      '+1234567890',
      null,
      OtpPurpose.REGISTRATION,
      [OtpType.WHATSAPP_OTP],
      undefined,
      undefined,
      undefined,
    );
  });

  it('throws ConflictException if phone number is already registered', async () => {
    mockProfileService.findByPhoneNumber.mockResolvedValue({ id: 'user-1' } as User);

    await expect(
      service.sendRegistrationOtp({
        phoneNumber: '+1234567890',
        otpTypes: [OtpType.WHATSAPP_OTP],
      }),
    ).rejects.toThrow(ConflictException);

    expect(mockOtpService.generateAndSendOtp).not.toHaveBeenCalled();
  });

  it('throws InternalServerErrorException when OTP delivery fails', async () => {
    mockProfileService.findByPhoneNumber.mockResolvedValue(null);
    mockOtpService.generateAndSendOtp.mockRejectedValue(
      new InternalServerErrorException('Failed to send OTP'),
    );

    await expect(
      service.sendRegistrationOtp({
        phoneNumber: '+1234567890',
        otpTypes: [OtpType.SMS_OTP],
      }),
    ).rejects.toThrow(InternalServerErrorException);
  });
});
