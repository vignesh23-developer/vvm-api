import { Test, TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Request } from 'express';
import { RegisterController } from './register.controller';
import { RegisterService } from './services/register.service';
import { SendRegistrationOtpDto } from './dto/send-registration-otp.dto';
import { OtpType } from '../../shared/enums/otp-type.enum';

describe('RegisterController', () => {
  let controller: RegisterController;
  const mockRegisterService = {
    sendRegistrationOtp: jest.fn<RegisterService['sendRegistrationOtp']>(),
    register: jest.fn<RegisterService['register']>(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [RegisterController],
      providers: [
        {
          provide: RegisterService,
          useValue: mockRegisterService,
        },
      ],
    }).compile();

    controller = module.get<RegisterController>(RegisterController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should forward WhatsApp OTP channel to RegisterService', async () => {
    const dto = plainToInstance(SendRegistrationOtpDto, {
      phoneNumber: '+1234567890',
      otpTypes: [OtpType.WHATSAPP_OTP],
    });
    const req = {
      ip: '127.0.0.1',
      headers: { 'user-agent': 'jest-test' },
    } as unknown as Request;

    mockRegisterService.sendRegistrationOtp.mockResolvedValue({
      message: 'OTP sent successfully',
    });

    const result = await controller.sendRegistrationOtp(dto, req);

    expect(result).toEqual({ message: 'OTP sent successfully' });
    expect(mockRegisterService.sendRegistrationOtp).toHaveBeenCalledWith(
      dto,
      '127.0.0.1',
      'jest-test',
    );
  });

  it('should forward SMS OTP channel to RegisterService', async () => {
    const dto = plainToInstance(SendRegistrationOtpDto, {
      phoneNumber: '+1234567890',
      otpTypes: [OtpType.SMS_OTP],
    });
    const req = {
      ip: '127.0.0.1',
      headers: { 'user-agent': 'jest-test' },
    } as unknown as Request;

    mockRegisterService.sendRegistrationOtp.mockResolvedValue({
      message: 'OTP sent successfully',
    });

    await controller.sendRegistrationOtp(dto, req);

    expect(mockRegisterService.sendRegistrationOtp).toHaveBeenCalledWith(
      dto,
      '127.0.0.1',
      'jest-test',
    );
  });

  describe('SendRegistrationOtpDto validation', () => {
    it('defaults otpTypes to WHATSAPP_OTP when omitted', async () => {
      const dto = plainToInstance(SendRegistrationOtpDto, {
        phoneNumber: '+1234567890',
      });
      const errors = await validate(dto);

      expect(errors).toHaveLength(0);
      expect(dto.otpTypes).toEqual([OtpType.WHATSAPP_OTP]);
    });

    it('accepts WHATSAPP_OTP and SMS_OTP channels', async () => {
      for (const channel of [OtpType.WHATSAPP_OTP, OtpType.SMS_OTP]) {
        const dto = plainToInstance(SendRegistrationOtpDto, {
          phoneNumber: '+1234567890',
          otpTypes: [channel],
        });
        const errors = await validate(dto);
        expect(errors).toHaveLength(0);
      }
    });

    it('rejects unsupported or empty otpTypes', async () => {
      const emptyDto = plainToInstance(SendRegistrationOtpDto, {
        phoneNumber: '+1234567890',
        otpTypes: [],
      });
      expect(await validate(emptyDto)).not.toHaveLength(0);

      const emailDto = plainToInstance(SendRegistrationOtpDto, {
        phoneNumber: '+1234567890',
        otpTypes: [OtpType.EMAIL_OTP],
      });
      expect(await validate(emailDto)).not.toHaveLength(0);
    });
  });
});
