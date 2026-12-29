import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import axios from 'axios';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { KycService } from './kyc.service';
import { isLocalKycBypassEnabled } from '../utils/local-kyc-bypass';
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

describe('Local KYC Bypass', () => {
  describe('isLocalKycBypassEnabled', () => {
    it('returns true only when NODE_ENV=development, LOCAL_KYC_BYPASS=true, local DB_HOST, and DB_NAME=vvm_dev', () => {
      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'development',
            LOCAL_KYC_BYPASS: 'true',
            DB_HOST: '127.0.0.1',
            DB_NAME: 'vvm_dev',
          }),
        ),
      ).toBe(true);

      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'development',
            LOCAL_KYC_BYPASS: 'true',
            DB_HOST: 'localhost',
            DB_NAME: 'vvm_dev',
          }),
        ),
      ).toBe(true);
    });

    it('returns false when LOCAL_KYC_BYPASS is missing or false', () => {
      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'development',
            DB_HOST: '127.0.0.1',
            DB_NAME: 'vvm_dev',
          }),
        ),
      ).toBe(false);

      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'development',
            LOCAL_KYC_BYPASS: 'false',
            DB_HOST: '127.0.0.1',
            DB_NAME: 'vvm_dev',
          }),
        ),
      ).toBe(false);
    });

    it('returns false in QA even when LOCAL_KYC_BYPASS=true', () => {
      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'qa',
            LOCAL_KYC_BYPASS: 'true',
            DB_HOST: '127.0.0.1',
            DB_NAME: 'vvm_dev',
          }),
        ),
      ).toBe(false);
    });

    it('returns false in Production even when LOCAL_KYC_BYPASS=true', () => {
      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'production',
            LOCAL_KYC_BYPASS: 'true',
            DB_HOST: '127.0.0.1',
            DB_NAME: 'vvm_dev',
          }),
        ),
      ).toBe(false);
    });

    it('returns false when DB_HOST is non-local or DB_NAME is not vvm_dev', () => {
      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'development',
            LOCAL_KYC_BYPASS: 'true',
            DB_HOST: 'prod-db.internal',
            DB_NAME: 'vvm_dev',
          }),
        ),
      ).toBe(false);

      expect(
        isLocalKycBypassEnabled(
          createConfigService({
            NODE_ENV: 'development',
            LOCAL_KYC_BYPASS: 'true',
            DB_HOST: 'localhost',
            DB_NAME: 'vvm_prod',
          }),
        ),
      ).toBe(false);
    });

    it('fails closed when ConfigService is undefined', () => {
      expect(isLocalKycBypassEnabled(undefined)).toBe(false);
    });
  });

  describe('KycService behavior', () => {
    let kycRepo: {
      findOne: jest.Mock<any>;
      create: jest.Mock<any>;
      save: jest.Mock<any>;
    };
    let userRepo: {
      findOne: jest.Mock<any>;
      save: jest.Mock<any>;
    };
    let axiosPostSpy: jest.SpiedFunction<typeof axios.post>;

    beforeEach(() => {
      kycRepo = {
        findOne: jest.fn<any>().mockResolvedValue(null),
        create: jest.fn<any>((d: unknown) => d),
        save: jest.fn<any>(),
      };
      userRepo = {
        findOne: jest.fn<any>().mockResolvedValue({
          id: 'user-1',
          isKycVerified: false,
        }),
        save: jest.fn<any>(),
      };
      axiosPostSpy = jest.spyOn(axios, 'post').mockResolvedValue({ data: {} } as never);
    });

    function createKycService(env: Record<string, string>) {
      return new KycService(
        kycRepo as unknown as Repository<KycVerification>,
        userRepo as unknown as Repository<User>,
        createConfigService(env),
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
    }

    it('skips Surepass calls and keeps actual user KYC status unverified in local dev', async () => {
      const service = createKycService({
        NODE_ENV: 'development',
        LOCAL_KYC_BYPASS: 'true',
        DB_HOST: '127.0.0.1',
        DB_NAME: 'vvm_dev',
        SUREPASS_API_KEY: 'local_dev_dummy_surepass_key',
      });

      const initResult = await service.initiateKyc('user-1', {
        entityType: KycEntityType.USER,
        verificationType: VerificationType.AADHAAR,
      });
      expect(initResult.success).toBe(true);
      expect(initResult.verificationId).toBe('local-kyc-bypass');
      expect(axiosPostSpy).not.toHaveBeenCalled();
      expect(kycRepo.save).not.toHaveBeenCalled();
      expect(userRepo.save).not.toHaveBeenCalled();

      const completeResult = await service.completeKyc('user-1', {
        clientId: 'any-client-id',
      });
      expect(completeResult.success).toBe(true);
      expect(axiosPostSpy).not.toHaveBeenCalled();
      expect(kycRepo.save).not.toHaveBeenCalled();
      expect(userRepo.save).not.toHaveBeenCalled();

      const statusResult = await service.getMyKycStatus('user-1');
      expect(statusResult.isVerified).toBe(false);
      expect(statusResult.localKycBypass).toBe(true);
    });

    it('does not activate bypass in QA or Production and preserves normal KYC workflow', async () => {
      for (const envName of ['qa', 'production']) {
        const service = createKycService({
          NODE_ENV: envName,
          LOCAL_KYC_BYPASS: 'true',
          DB_HOST: '127.0.0.1',
          DB_NAME: 'vvm_dev',
          SUREPASS_API_KEY: 'prod-key',
        });

        const statusResult = await service.getMyKycStatus('user-1');
        expect(statusResult.isVerified).toBe(false);
        expect(statusResult.localKycBypass).toBeUndefined();

        await expect(
          service.completeKyc('user-1', { clientId: 'missing-client' }),
        ).rejects.toThrow(NotFoundException);
      }
    });
  });
});
