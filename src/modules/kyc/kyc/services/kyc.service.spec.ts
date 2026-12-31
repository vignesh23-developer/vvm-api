import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { KycService } from './kyc.service';
import { KycVerification } from '../../entities/kyc-verification.entity';
import { KycEntityType, VerificationType } from '../../enums';
import { User } from '../../../users/entities/user.entity';

function createConfigService(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key in values ? values[key] : defaultValue,
    ),
    getOrThrow: jest.fn((key: string) => values[key] ?? 'dummy-surepass-key'),
  } as unknown as ConfigService;
}

describe('KycService', () => {
  let kycRepo: {
    findOne: jest.Mock<any>;
    create: jest.Mock<any>;
    save: jest.Mock<any>;
  };
  let userRepo: {
    findOne: jest.Mock<any>;
    update: jest.Mock<any>;
  };

  beforeEach(() => {
    kycRepo = {
      findOne: jest.fn<any>().mockResolvedValue(null),
      create: jest.fn<any>((d: unknown) => d),
      save: jest.fn<any>(),
    };
    userRepo = {
      findOne: jest.fn<any>().mockResolvedValue({
        id: 'user-1',
        firstName: 'Test',
        lastName: 'User',
        isKycVerified: false,
      }),
      update: jest.fn<any>(),
    };
  });

  function createKycService(env: Record<string, string> = {}) {
    return new KycService(
      kycRepo as unknown as Repository<KycVerification>,
      userRepo as unknown as Repository<User>,
      createConfigService({ SUREPASS_API_KEY: 'test-key', ...env }),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { send: jest.fn<any>().mockResolvedValue(undefined) } as never,
      {} as never,
    );
  }

  it('throws NotFoundException when verification record does not exist during completeKyc', async () => {
    const service = createKycService({ NODE_ENV: 'development' });

    await expect(
      service.completeKyc('user-1', { clientId: 'missing-client' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws BadRequestException and does not mark user verified when Surepass download fails', async () => {
    const kycRecord: any = {
      id: 'kyc-1',
      userId: 'user-1',
      entityType: KycEntityType.USER,
      entityId: 'user-1',
      verificationType: VerificationType.AADHAAR,
      status: 'PENDING',
      surepassClientId: 'surepass-client-1',
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    };
    kycRepo.findOne.mockResolvedValue(kycRecord);
    kycRepo.save.mockImplementation(async (entity: any) =>
      Object.assign(kycRecord, entity),
    );

    const service = createKycService();
    jest.spyOn(service as any, 'callSurepassDownloadAadhaar').mockResolvedValue({
      success: false,
      message_code: 'DOWNLOAD_FAILED',
      message: 'Failed to download Aadhaar details',
    });

    await expect(
      service.completeKyc('user-1', { clientId: 'surepass-client-1' }),
    ).rejects.toThrow(BadRequestException);

    expect(userRepo.update).not.toHaveBeenCalled();
    const status = await service.getMyKycStatus('user-1');
    expect(status.isVerified).toBe(false);
    expect((status as any).localKycBypass).toBeUndefined();
  });

  it('persists VERIFIED status on kyc_verifications and user on genuine Surepass verification', async () => {
    const kycRecord: any = {
      id: 'kyc-real-1',
      userId: 'user-1',
      entityType: KycEntityType.USER,
      entityId: 'user-1',
      verificationType: VerificationType.AADHAAR,
      status: 'PENDING',
      surepassClientId: 'surepass-client-1',
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    };
    let userVerified = false;
    kycRepo.findOne.mockResolvedValue(kycRecord);
    kycRepo.save.mockImplementation(async (entity: any) =>
      Object.assign(kycRecord, entity),
    );
    userRepo.findOne.mockImplementation(async () => ({
      id: 'user-1',
      firstName: 'Test',
      lastName: 'User',
      isKycVerified: userVerified,
      kycVerifiedAt: userVerified ? new Date() : null,
      aadhaarNumberMasked: userVerified ? 'XXXX-XXXX-1234' : null,
    }));
    userRepo.update.mockImplementation(async (_id: string, patch: any) => {
      if (patch.isKycVerified) userVerified = true;
    });

    const service = createKycService({ NODE_ENV: 'production' });

    jest.spyOn(service as any, 'callSurepassDownloadAadhaar').mockResolvedValue({
      success: true,
      data: {
        client_id: 'surepass-client-1',
        digilocker_metadata: {
          name: 'Test User',
          gender: 'M',
          dob: '1990-01-01',
          mobile_number: '9999999999',
        },
        aadhaar_xml_data: {
          full_name: 'Test User',
          masked_aadhaar: 'XXXX-XXXX-1234',
          dob: '1990-01-01',
          gender: 'M',
          full_address: 'Chennai',
          address: {},
          zip: '600001',
        },
      },
    });
    jest.spyOn(service as any, 'addKYCCashbackAmount').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'ensureAgentCompanyProfile').mockResolvedValue(undefined);

    const completeResult = await service.completeKyc('user-1', {
      clientId: 'surepass-client-1',
    });
    expect(completeResult.success).toBe(true);
    expect(kycRecord.status).toBe('VERIFIED');
    expect(userRepo.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ isKycVerified: true }),
    );

    const statusResult = await service.getMyKycStatus('user-1');
    expect(statusResult.isVerified).toBe(true);
    expect(statusResult.latestAttempt?.status).toBe('VERIFIED');
    expect((statusResult as any).localKycBypass).toBeUndefined();
  });
});
