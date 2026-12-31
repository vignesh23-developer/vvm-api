import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { Repository } from 'typeorm';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { OtpService } from './otp.service';
import { SmsOtpService } from './sms-otp.service';
import { EmailOtpService } from './email-otp.service';
import { WhatsAppOtpService, WhatsAppApiError } from './whatsapp-otp.service';
import { CustomOtpService } from './custom-otp.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { SmsService } from '../sms/sms.service';
import { Otp } from '../../entities/otp.entity';
import { OtpPurpose } from '../../enums/otp-purpose.enum';
import { OtpType } from '../../enums/otp-type.enum';

function createConfigService(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key in values ? values[key] : defaultValue,
    ),
  } as unknown as ConfigService;
}

describe('OTP Channel Delivery', () => {
  let otpRepository: {
    findOne: jest.Mock;
    update: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let smsOtpService: { send: jest.Mock<SmsOtpService['send']> };
  let emailOtpService: { send: jest.Mock<EmailOtpService['send']> };
  let whatsAppOtpService: { send: jest.Mock<WhatsAppOtpService['send']> };
  let customOtpService: { send: jest.Mock<CustomOtpService['send']> };
  let otpService: OtpService;

  beforeEach(() => {
    otpRepository = {
      findOne: jest.fn<any>().mockResolvedValue(null),
      update: jest.fn<any>().mockResolvedValue({ affected: 0 }),
      create: jest.fn<any>((data: unknown) => data),
      save: jest.fn<any>().mockResolvedValue({ id: 'otp-1' }),
    };
    smsOtpService = { send: jest.fn<SmsOtpService['send']>().mockResolvedValue(undefined) };
    emailOtpService = { send: jest.fn<EmailOtpService['send']>().mockResolvedValue(undefined) };
    whatsAppOtpService = { send: jest.fn<WhatsAppOtpService['send']>().mockResolvedValue(undefined) };
    customOtpService = { send: jest.fn<CustomOtpService['send']>().mockResolvedValue(undefined) };

    otpService = new OtpService(
      otpRepository as unknown as Repository<Otp>,
      smsOtpService as unknown as SmsOtpService,
      emailOtpService as unknown as EmailOtpService,
      whatsAppOtpService as unknown as WhatsAppOtpService,
      customOtpService as unknown as CustomOtpService,
    );
  });

  describe('OtpService.generateAndSendOtp', () => {
    it('invokes WhatsAppOtpService when WHATSAPP_OTP is requested', async () => {
      const result = await otpService.generateAndSendOtp(
        '+1234567890',
        null,
        OtpPurpose.REGISTRATION,
        [OtpType.WHATSAPP_OTP],
      );

      expect(result.message).toContain('OTP sent successfully');
      expect(whatsAppOtpService.send).toHaveBeenCalledTimes(1);
      expect(smsOtpService.send).not.toHaveBeenCalled();
    });

    it('invokes SmsOtpService when SMS_OTP is requested', async () => {
      const result = await otpService.generateAndSendOtp(
        '+1234567890',
        null,
        OtpPurpose.REGISTRATION,
        [OtpType.SMS_OTP],
      );

      expect(result.message).toContain('OTP sent successfully');
      expect(smsOtpService.send).toHaveBeenCalledTimes(1);
      expect(whatsAppOtpService.send).not.toHaveBeenCalled();
    });

    it('fails with InternalServerErrorException when WhatsApp delivery fails', async () => {
      whatsAppOtpService.send.mockRejectedValue(
        new WhatsAppApiError('NOT_CONFIGURED', 'WhatsApp provider is not configured'),
      );

      await expect(
        otpService.generateAndSendOtp(
          '+1234567890',
          null,
          OtpPurpose.REGISTRATION,
          [OtpType.WHATSAPP_OTP],
        ),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('fails with InternalServerErrorException when SMS delivery fails', async () => {
      smsOtpService.send.mockRejectedValue(new Error('SMS provider is not configured'));

      await expect(
        otpService.generateAndSendOtp(
          '+1234567890',
          null,
          OtpPurpose.REGISTRATION,
          [OtpType.SMS_OTP],
        ),
      ).rejects.toThrow(InternalServerErrorException);
    });
  });

  describe('WhatsAppOtpService and WhatsAppService', () => {
    it('returns NOT_CONFIGURED when WhatsApp API URL or token is missing', async () => {
      const whatsAppService = new WhatsAppService(
        {} as HttpService,
        createConfigService({}),
      );

      const result = await whatsAppService.send({
        phoneNumber: '+1234567890',
        templateName: 'otp_template',
        bodyParameters: ['123456'],
      });

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NOT_CONFIGURED');
    });

    it('throws WhatsAppApiError when WHATSAPP_ENABLED is false in development', async () => {
      const whatsAppService = {
        send: jest.fn<WhatsAppService['send']>(),
      } as unknown as WhatsAppService;
      const service = new WhatsAppOtpService(
        whatsAppService,
        createConfigService({
          NODE_ENV: 'development',
          WHATSAPP_ENABLED: 'false',
          WHATSAPP_TEMPLATE_NAME: 'otp_template',
        }),
      );

      await expect(
        service.send('+1234567890', '123456', 'account registration'),
      ).rejects.toThrow(WhatsAppApiError);
      expect(whatsAppService.send).not.toHaveBeenCalled();
    });

    it('throws WhatsAppApiError when WHATSAPP_TEMPLATE_NAME is missing', async () => {
      const whatsAppService = {
        send: jest.fn<WhatsAppService['send']>(),
      } as unknown as WhatsAppService;
      const service = new WhatsAppOtpService(
        whatsAppService,
        createConfigService({ NODE_ENV: 'development' }),
      );

      await expect(
        service.send('+1234567890', '123456', 'account registration'),
      ).rejects.toThrow(WhatsAppApiError);
      expect(whatsAppService.send).not.toHaveBeenCalled();
    });

    it('throws WhatsAppApiError when WhatsAppService returns failure', async () => {
      const whatsAppService = {
        send: jest.fn<WhatsAppService['send']>().mockResolvedValue({
          success: false,
          errorCode: 'NOT_CONFIGURED',
          error: 'WhatsApp provider is not configured',
        }),
      } as unknown as WhatsAppService;
      const service = new WhatsAppOtpService(
        whatsAppService,
        createConfigService({ WHATSAPP_TEMPLATE_NAME: 'otp_template' }),
      );

      await expect(
        service.send('+1234567890', '123456', 'account registration'),
      ).rejects.toThrow(WhatsAppApiError);
    });
  });

  describe('SmsOtpService and SmsService', () => {
    it('returns NOT_CONFIGURED when Fast2SMS credentials are missing', async () => {
      const smsService = new SmsService(createConfigService({}));

      const result = await smsService.send({
        phoneNumber: '+1234567890',
        templateId: '205098',
        variables: ['123456', '10'],
      });

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NOT_CONFIGURED');
    });

    it('throws when SmsService returns failure', async () => {
      const smsService = {
        send: jest.fn<SmsService['send']>().mockResolvedValue({
          success: false,
          errorCode: 'API_ERROR',
          error: 'Invalid template',
        }),
      } as unknown as SmsService;
      const service = new SmsOtpService(smsService, createConfigService({}));

      await expect(
        service.send('+1234567890', '123456', 'account registration'),
      ).rejects.toThrow('Invalid template');
    });

    it('succeeds when SmsService delivers the OTP', async () => {
      const smsService = {
        send: jest.fn<SmsService['send']>().mockResolvedValue({
          success: true,
          requestId: 'req-123',
        }),
      } as unknown as SmsService;
      const service = new SmsOtpService(smsService, createConfigService({}));

      await expect(
        service.send('+1234567890', '123456', 'account registration'),
      ).resolves.toBeUndefined();
    });
  });

  describe('Local development registration OTP bypass', () => {
    function createOtpServiceWithEnv(env: Record<string, string>) {
      const execute = jest.fn<any>().mockResolvedValue({ affected: 1 });
      const andWhere = jest.fn<any>();
      const where = jest.fn<any>();
      const set = jest.fn<any>();
      const updateBuilder = jest.fn<any>();

      const queryBuilder = {
        update: updateBuilder,
        set,
        where,
        andWhere,
        execute,
      };
      updateBuilder.mockReturnValue(queryBuilder);
      set.mockReturnValue(queryBuilder);
      where.mockReturnValue(queryBuilder);
      andWhere.mockReturnValue(queryBuilder);

      const repo = {
        findOne: jest.fn<any>().mockResolvedValue(null),
        update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
        increment: jest.fn<any>().mockResolvedValue({ affected: 1 }),
        create: jest.fn<any>((data: unknown) => data),
        save: jest.fn<any>().mockResolvedValue({ id: 'otp-1' }),
        createQueryBuilder: jest.fn<any>().mockReturnValue(queryBuilder),
      };

      const service = new OtpService(
        repo as unknown as Repository<Otp>,
        smsOtpService as unknown as SmsOtpService,
        emailOtpService as unknown as EmailOtpService,
        whatsAppOtpService as unknown as WhatsAppOtpService,
        customOtpService as unknown as CustomOtpService,
        createConfigService(env),
      );

      return { service, repo };
    }

    it('accepts test OTP 123456 in local development when all conditions are satisfied', async () => {
      const { service, repo } = createOtpServiceWithEnv({
        NODE_ENV: 'development',
        LOCAL_OTP_BYPASS: 'true',
        DB_HOST: '127.0.0.1',
        DB_NAME: 'vvm_dev',
      });

      const sendResult = await service.generateAndSendOtp(
        '+1234567890',
        null,
        OtpPurpose.REGISTRATION,
        [OtpType.WHATSAPP_OTP],
      );
      expect(sendResult.message).toContain('OTP sent successfully');
      expect(whatsAppOtpService.send).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalled();

      const verifyResult = await service.verifyOtp(
        '+1234567890',
        '123456',
        OtpPurpose.REGISTRATION,
      );
      expect(verifyResult).toEqual({ isValid: true, userId: '' });
    });

    it('rejects test OTP 123456 in development without LOCAL_OTP_BYPASS=true', async () => {
      const { service } = createOtpServiceWithEnv({
        NODE_ENV: 'development',
        DB_HOST: '127.0.0.1',
        DB_NAME: 'vvm_dev',
      });

      await expect(
        service.verifyOtp('+1234567890', '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects test OTP 123456 in QA even if LOCAL_OTP_BYPASS=true', async () => {
      const { service } = createOtpServiceWithEnv({
        NODE_ENV: 'qa',
        LOCAL_OTP_BYPASS: 'true',
        DB_HOST: '127.0.0.1',
        DB_NAME: 'vvm_dev',
      });

      await expect(
        service.verifyOtp('+1234567890', '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects test OTP 123456 in Production even if LOCAL_OTP_BYPASS=true', async () => {
      const { service } = createOtpServiceWithEnv({
        NODE_ENV: 'production',
        LOCAL_OTP_BYPASS: 'true',
        DB_HOST: '127.0.0.1',
        DB_NAME: 'vvm_dev',
      });

      await expect(
        service.verifyOtp('+1234567890', '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects test OTP 123456 if DB_HOST is non-local or DB_NAME is not vvm_dev', async () => {
      const remoteHost = createOtpServiceWithEnv({
        NODE_ENV: 'development',
        LOCAL_OTP_BYPASS: 'true',
        DB_HOST: 'db.internal',
        DB_NAME: 'vvm_dev',
      });
      await expect(
        remoteHost.service.verifyOtp('+1234567890', '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(BadRequestException);

      const wrongDb = createOtpServiceWithEnv({
        NODE_ENV: 'development',
        LOCAL_OTP_BYPASS: 'true',
        DB_HOST: 'localhost',
        DB_NAME: 'vvm_prod',
      });
      await expect(
        wrongDb.service.verifyOtp('+1234567890', '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(BadRequestException);
    });

    it('preserves existing real OTP verification behavior', async () => {
      const { service, repo } = createOtpServiceWithEnv({
        NODE_ENV: 'production',
      });

      const future = new Date(Date.now() + 5 * 60 * 1000);
      repo.findOne.mockResolvedValue({
        id: 'otp-real-1',
        phoneNumber: '+1234567890',
        code: '654321',
        purpose: OtpPurpose.REGISTRATION,
        isUsed: false,
        expiresAt: future,
        attemptCount: 0,
        referanceId: 'user-123',
      });

      const validResult = await service.verifyOtp(
        '+1234567890',
        '654321',
        OtpPurpose.REGISTRATION,
      );
      expect(validResult).toEqual({ isValid: true, userId: 'user-123' });

      await expect(
        service.verifyOtp('+1234567890', '999999', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
