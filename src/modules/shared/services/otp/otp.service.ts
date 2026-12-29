import {
  Injectable,
  Optional,
  BadRequestException,
  InternalServerErrorException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt, timingSafeEqual } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan, MoreThan, MoreThanOrEqual } from 'typeorm';
import { Otp } from '../../entities/otp.entity';
import { OtpPurpose } from '../../enums/otp-purpose.enum';
import { OtpType } from '../../enums/otp-type.enum';
import { SmsOtpService } from './sms-otp.service';
import { EmailOtpService } from './email-otp.service';
import { WhatsAppOtpService } from './whatsapp-otp.service';
import { CustomOtpService } from './custom-otp.service';

@Injectable()
export class OtpService {
  private readonly OTP_EXPIRY_MINUTES = 10;
  private readonly MAX_ATTEMPTS = 5;
  private readonly RATE_LIMIT_MINUTES = 2; // Minimum time between OTP requests
  private readonly LOCAL_DEV_TEST_OTP = '123456';

  constructor(
    @InjectRepository(Otp)
    private otpRepository: Repository<Otp>,
    private readonly smsOtpService: SmsOtpService,
    private readonly emailOtpService: EmailOtpService,
    private readonly whatsAppOtpService: WhatsAppOtpService,
    private readonly customOtpService: CustomOtpService,
    @Optional() private readonly configService?: ConfigService
  ) {}

  async generateAndSendOtp(
    phoneNumber: string,
    email: string | null = null,
    purpose: OtpPurpose,
    otpTypes?: OtpType | OtpType[],
    referanceId?: string,
    ipAddress?: string,
    userAgent?: string
  ): Promise<{ message: string }> {
    try {
      // Check rate limiting
      await this.checkRateLimit(phoneNumber, purpose);

      // Invalidate any existing OTPs for this phone number and purpose
      await this.invalidateExistingOtps(phoneNumber, purpose);

      const useLocalBypass =
        purpose === OtpPurpose.REGISTRATION &&
        this.isLocalRegistrationOtpBypassEnabled();

      // Generate 6-digit OTP
      const code = useLocalBypass
        ? this.LOCAL_DEV_TEST_OTP
        : this.generateOtpCode();

      // Calculate expiry time
      const expiresAt = new Date();
      expiresAt.setMinutes(expiresAt.getMinutes() + this.OTP_EXPIRY_MINUTES);

      // Normalize and dedupe channels
      const normalizedTypes = this.normalizeOtpTypes(otpTypes);

      // Store OTP in a database (single record with multiple channels)
      const otp = this.otpRepository.create({
        phoneNumber,
        code,
        purpose,
        otpTypes: normalizedTypes,
        expiresAt,
        referanceId,
        ipAddress,
        userAgent
      });

      await this.otpRepository.save(otp);

      if (!useLocalBypass) {
        // Send across all requested channels
        await this.sendOtp(phoneNumber, email, code, purpose, normalizedTypes);
      }

      return {
        message: `OTP sent successfully to ${phoneNumber}. Valid for ${this.OTP_EXPIRY_MINUTES} minutes.`
      };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new InternalServerErrorException('Failed to send OTP');
    }
  }

  async verifyOtp(
    phoneNumber: string,
    code: string,
    purpose: OtpPurpose,
    ipAddress?: string
  ): Promise<{ isValid: boolean; userId?: string }> {
    try {
      if (
        purpose === OtpPurpose.REGISTRATION &&
        this.isLocalRegistrationOtpBypassEnabled() &&
        this.codesMatch(this.LOCAL_DEV_TEST_OTP, code)
      ) {
        return { isValid: true, userId: '' };
      }

      // Find the most recent valid OTP
      const otp = await this.otpRepository.findOne({
        where: {
          phoneNumber,
          purpose,
          isUsed: false
        },
        order: { createdAt: 'DESC' }
      });

      if (!otp) {
        throw new BadRequestException(
          'No valid OTP found. Please request a new one.'
        );
      }

      // Check if OTP is expired
      if (new Date() > otp.expiresAt) {
        await this.markOtpAsUsed(otp.id);
        throw new BadRequestException(
          'OTP has expired. Please request a new one.'
        );
      }

      // Check attempt count
      if (otp.attemptCount >= this.MAX_ATTEMPTS) {
        await this.markOtpAsUsed(otp.id);
        throw new BadRequestException(
          'Maximum OTP verification attempts exceeded. Please request a new one.'
        );
      }

      // Reserve an attempt before comparing. The limit is part of the UPDATE,
      // so parallel requests cannot get more than MAX_ATTEMPTS guesses.
      const reserved = await this.otpRepository
        .createQueryBuilder()
        .update()
        .set({ attemptCount: () => '"attemptCount" + 1' })
        .where('id = :id', { id: otp.id })
        .andWhere('"isUsed" = false')
        .andWhere('"attemptCount" < :max', { max: this.MAX_ATTEMPTS })
        .execute();
      if (!reserved.affected) {
        throw new BadRequestException(
          'Maximum OTP verification attempts exceeded. Please request a new one.'
        );
      }

      const isValidCode = this.codesMatch(otp.code, code);

      if (!isValidCode) {
        throw new BadRequestException(
          `Invalid OTP. ${this.MAX_ATTEMPTS - (otp.attemptCount + 1)} attempts remaining.`
        );
      }

      // Mark OTP as used; only one request may succeed with it
      const consumed = await this.otpRepository.update(
        { id: otp.id, isUsed: false },
        { isUsed: true }
      );
      if (!consumed.affected) {
        throw new BadRequestException(
          'No valid OTP found. Please request a new one.'
        );
      }

      return {
        isValid: true,
        userId: otp.referanceId || ''
      };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new InternalServerErrorException('Failed to verify OTP');
    }
  }

  async hasValidOtp(
    phoneNumber: string,
    purpose: OtpPurpose
  ): Promise<boolean> {
    const otp = await this.otpRepository.findOne({
      where: {
        phoneNumber,
        purpose,
        isUsed: false,
        expiresAt: MoreThan(new Date())
      }
    });

    return !!otp;
  }

  private isLocalRegistrationOtpBypassEnabled(): boolean {
    if (!this.configService) {
      return false;
    }

    const nodeEnv = (this.configService.get<string>('NODE_ENV') ?? '').trim();
    const bypassFlag = String(
      this.configService.get<string | boolean>('LOCAL_OTP_BYPASS') ?? ''
    )
      .trim()
      .toLowerCase();
    const dbHost = (this.configService.get<string>('DB_HOST') ?? '')
      .trim()
      .toLowerCase();
    const dbName = (this.configService.get<string>('DB_NAME') ?? '').trim();

    return (
      nodeEnv === 'development' &&
      bypassFlag === 'true' &&
      (dbHost === 'localhost' || dbHost === '127.0.0.1') &&
      dbName === 'vvm_dev'
    );
  }

  private generateOtpCode(): string {
    return randomInt(100000, 1000000).toString();
  }

  private async checkRateLimit(
    phoneNumber: string,
    purpose: OtpPurpose
  ): Promise<void> {
    const utcDate = new Date().toUTCString();
    const rateLimitTime = new Date(utcDate);
    rateLimitTime.setMinutes(
      rateLimitTime.getMinutes() - this.RATE_LIMIT_MINUTES
    );

    const recentOtp = await this.otpRepository.findOne({
      where: {
        phoneNumber,
        purpose,
        createdAt: MoreThanOrEqual(rateLimitTime)
      },
      order: { createdAt: 'DESC' }
    });

    if (recentOtp) {
      const waitTime = Math.ceil(
        (this.RATE_LIMIT_MINUTES * 60000 -
          (Date.now() - recentOtp.createdAt.getTime())) /
          1000
      );
      throw new BadRequestException(
        `Please wait ${waitTime} seconds before requesting another OTP`
      );
    }
  }

  private async invalidateExistingOtps(
    phoneNumber: string,
    purpose: OtpPurpose
  ): Promise<void> {
    await this.otpRepository.update(
      {
        phoneNumber,
        purpose,
        isUsed: false
      },
      {
        isUsed: true
      }
    );
  }

  private async markOtpAsUsed(otpId: string): Promise<void> {
    await this.otpRepository.update(otpId, { isUsed: true });
  }

  private codesMatch(expected: string, given: string): boolean {
    const a = Buffer.from(String(expected));
    const b = Buffer.from(String(given));
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private normalizeOtpTypes(otpTypes?: OtpType | OtpType[]): OtpType[] {
    const types = Array.isArray(otpTypes)
      ? otpTypes
      : otpTypes
        ? [otpTypes]
        : [OtpType.SMS_OTP];
    return Array.from(new Set(types)); // ensure no duplicates
  }

  private async sendOtp(
    recipient: string,
    email: string | null,
    code: string,
    purpose: OtpPurpose,
    otpTypes: OtpType[]
  ): Promise<void> {
    const purposeText = this.getPurposeText(purpose);
    for (const type of otpTypes) {
      switch (type) {
        case OtpType.EMAIL_OTP:
          if (email) {
            await this.emailOtpService.send(email, code, purposeText);
          }
          break;
        case OtpType.WHATSAPP_OTP:
          await this.whatsAppOtpService.send(recipient, code, purposeText);
          break;
        case OtpType.CUSTOM_OTP:
          await this.customOtpService.send(recipient, code, purposeText);
          break;
        case OtpType.SMS_OTP:
        default:
          await this.smsOtpService.send(recipient, code, purposeText);
          break;
      }
    }
  }

  private getPurposeText(purpose: OtpPurpose): string {
    switch (purpose) {
      case OtpPurpose.REGISTRATION:
        return 'account registration';
      case OtpPurpose.LOGIN:
        return 'login';
      case OtpPurpose.FORGOT_PASSWORD:
        return 'password reset';
      case OtpPurpose.PHONE_VERIFICATION:
        return 'phone verification';
      default:
        return 'verification';
    }
  }

  // Cleanup expired OTPs (should be called periodically)
  async cleanupExpiredOtps(): Promise<void> {
    const result = await this.otpRepository.delete({
      expiresAt: LessThan(new Date())
    });

    if (result.affected && result.affected > 0) {
      console.log(`Cleaned up ${result.affected} expired OTPs`);
    }
  }
}
