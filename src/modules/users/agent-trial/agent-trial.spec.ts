import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AgentTrialService } from './services/agent-trial.service';
import { AgentTrialController } from './agent-trial.controller';
import { AgentTrialFeatureGuard } from './guards/agent-trial-feature.guard';
import {
  AGENT_TRIAL_DURATION_DAYS,
  AgentFeatureKey,
  AgentTrialStatus,
  getRestrictedAgentFeatureKeys
} from './config/agent-trial-features.config';
import { User } from '../entities/user.entity';
import { UserType } from '../enums/usertype';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AdController } from '../../ads/ads/ad.controller';
import { AdService } from '../../ads/ads/services/ad.service';
import { AdImageGenerationService } from '../../ads/ads/services/ad-image-generation.service';

describe('Agent 15-Day Free Trial & Feature Access', () => {
  describe('AgentTrialService', () => {
    let userRepo: {
      findOne: jest.Mock<any>;
      update: jest.Mock<any>;
    };
    let service: AgentTrialService;

    beforeEach(() => {
      userRepo = {
        findOne: jest.fn<any>(),
        update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
      };
      service = new AgentTrialService(userRepo as unknown as Repository<User>);
    });

    it('initializes an exact 15-day trial once for a newly activated Agent', async () => {
      const now = new Date('2026-12-31T00:00:00.000Z');
      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        roles: [UserType.BUYER, UserType.AGENT],
        trialStartedAt: null,
        trialExpiresAt: null,
      });

      const res = await service.initializeTrialIfNeeded('agent-1', now);

      expect(res.initialized).toBe(true);
      expect(res.trialStartedAt).toEqual(now);
      const expectedExpiry = new Date(
        now.getTime() + AGENT_TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000,
      );
      expect(res.trialExpiresAt).toEqual(expectedExpiry);
      expect(userRepo.update).toHaveBeenCalledWith('agent-1', {
        trialStartedAt: now,
        trialExpiresAt: expectedExpiry,
      });
    });

    it('does not restart or extend an existing trial on subsequent calls', async () => {
      const existingStart = new Date('2026-12-01T00:00:00.000Z');
      const existingEnd = new Date('2026-12-16T00:00:00.000Z');
      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        roles: [UserType.AGENT],
        trialStartedAt: existingStart,
        trialExpiresAt: existingEnd,
      });

      const res = await service.initializeTrialIfNeeded(
        'agent-1',
        new Date('2026-12-31T00:00:00.000Z'),
      );

      expect(res.initialized).toBe(false);
      expect(res.trialStartedAt).toEqual(existingStart);
      expect(res.trialExpiresAt).toEqual(existingEnd);
      expect(userRepo.update).not.toHaveBeenCalled();
    });

    it('allows all Agent features during active trial and computes remaining days from server time', async () => {
      const start = new Date('2026-12-20T00:00:00.000Z');
      const expires = new Date('2027-01-04T00:00:00.000Z');
      const now = new Date('2026-12-31T00:00:00.000Z');
      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        trialStartedAt: start,
        trialExpiresAt: expires,
      });

      const info = await service.getTrialInfo('agent-1', now);
      expect(info.trial_status).toBe(AgentTrialStatus.ACTIVE);
      expect(info.remaining_trial_days).toBe(4);
      expect(info.restricted_features).toEqual([]);
      expect(info.available_features).toContain(AgentFeatureKey.PROPERTY_BOOST);
      expect(info.available_features).toContain(AgentFeatureKey.AD_BOOST);

      const access = await service.checkFeatureAccess(
        'agent-1',
        AgentFeatureKey.AD_BOOST,
        now,
      );
      expect(access.allowed).toBe(true);
    });

    it('restricts configured premium features when trial expires while allowing non-restricted features', async () => {
      const start = new Date('2026-12-01T00:00:00.000Z');
      const expires = new Date('2026-12-16T00:00:00.000Z');
      const now = new Date('2026-12-31T00:00:00.000Z');
      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        trialStartedAt: start,
        trialExpiresAt: expires,
      });

      const info = await service.getTrialInfo('agent-1', now);
      expect(info.trial_status).toBe(AgentTrialStatus.EXPIRED);
      expect(info.remaining_trial_days).toBe(0);
      expect(info.restricted_features).toEqual(getRestrictedAgentFeatureKeys());
      expect(info.available_features).toContain(AgentFeatureKey.PROPERTY_CREATE);
      expect(info.available_features).toContain(AgentFeatureKey.AD_CREATE);
      expect(info.available_features).not.toContain(AgentFeatureKey.AD_BOOST);

      const restrictedAccess = await service.checkFeatureAccess(
        'agent-1',
        AgentFeatureKey.PROPERTY_BOOST,
        now,
      );
      expect(restrictedAccess.allowed).toBe(false);

      const nonRestrictedAccess = await service.checkFeatureAccess(
        'agent-1',
        AgentFeatureKey.PROPERTY_CREATE,
        now,
      );
      expect(nonRestrictedAccess.allowed).toBe(true);
    });
  });

  describe('API & Guard Enforcement', () => {
    let app: INestApplication;
    let currentUser: { id: string; roles: string[] };
    let trialActive: boolean;

    const mockAdService = {
      boostAd: jest.fn<any>().mockResolvedValue({ boosted: true }),
      create: jest.fn<any>().mockResolvedValue({ id: 'ad-1' }),
    };

    const mockAgentTrialService = {
      getTrialInfo: jest.fn<any>(async () => ({
        trial_started_at: new Date('2026-12-01T00:00:00.000Z'),
        trial_expires_at: new Date('2026-12-16T00:00:00.000Z'),
        trial_status: trialActive ? AgentTrialStatus.ACTIVE : AgentTrialStatus.EXPIRED,
        remaining_trial_days: trialActive ? 10 : 0,
        available_features: trialActive
          ? Object.values(AgentFeatureKey)
          : [AgentFeatureKey.AD_CREATE],
        restricted_features: trialActive ? [] : getRestrictedAgentFeatureKeys(),
      })),
      checkFeatureAccess: jest.fn<any>(async (_userId: string, feature: AgentFeatureKey) => ({
        allowed: trialActive || !getRestrictedAgentFeatureKeys().includes(feature),
        trialStatus: trialActive ? AgentTrialStatus.ACTIVE : AgentTrialStatus.EXPIRED,
        trialExpiresAt: new Date('2026-12-16T00:00:00.000Z'),
      })),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      currentUser = { id: 'agent-1', roles: [UserType.AGENT] };
      trialActive = true;

      const moduleRef = await Test.createTestingModule({
        controllers: [AgentTrialController, AdController],
        providers: [
          RolesGuard,
          AgentTrialFeatureGuard,
          { provide: AgentTrialService, useValue: mockAgentTrialService },
          { provide: AdService, useValue: mockAdService },
          { provide: AdImageGenerationService, useValue: { generate: jest.fn() } },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (ctx: ExecutionContext) => {
            ctx.switchToHttp().getRequest().user = currentUser;
            return true;
          },
        })
        .compile();

      app = moduleRef.createNestApplication();
      await app.init();
    });

    afterEach(async () => {
      await app.close();
    });

    it('returns authenticated Agent own trial info on GET /agent/trial and blocks BUYER', async () => {
      await request(app.getHttpServer())
        .get('/agent/trial')
        .expect(200)
        .expect((res) => {
          expect(res.body.trial_status).toBe(AgentTrialStatus.ACTIVE);
          expect(res.body.remaining_trial_days).toBe(10);
        });
      expect(mockAgentTrialService.getTrialInfo).toHaveBeenCalledWith('agent-1');

      currentUser = { id: 'buyer-1', roles: [UserType.BUYER] };
      await request(app.getHttpServer()).get('/agent/trial').expect(403);
    });

    it('allows restricted endpoint during active trial and blocks direct API access when expired', async () => {
      trialActive = true;
      await request(app.getHttpServer()).post('/ads/ad-1/boost').expect(201);
      expect(mockAdService.boostAd).toHaveBeenCalledTimes(1);

      trialActive = false;
      await request(app.getHttpServer())
        .post('/ads/ad-1/boost')
        .expect(403)
        .expect((res) => {
          expect(res.body.error).toBe('TRIAL_EXPIRED_FEATURE_RESTRICTED');
          expect(res.body.trial_status).toBe(AgentTrialStatus.EXPIRED);
        });
      expect(mockAdService.boostAd).toHaveBeenCalledTimes(1);
    });
  });
});
