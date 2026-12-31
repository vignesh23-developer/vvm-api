import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  INestApplication,
  UnauthorizedException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AgentAccountService } from './services/agent-account.service';
import {
  AgentAccountController,
  AdminAgentAccountController
} from './agent-account.controller';
import { User } from '../entities/user.entity';
import {
  AccountDeletionRequest,
  DeletionRequestStatus
} from '../entities/account-deletion-request.entity';
import { AgentCompanyProfile } from '../entities/agent-company-profile.entity';
import { UserType } from '../enums/usertype';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { AgentIndexingService } from '../../search/services/agent-indexing.service';
import { DeviceSessionService } from '../../shared/services/auth/device-session.service';

describe('Agent Account Management & Deletion Requests', () => {
  describe('AgentAccountService', () => {
    let userRepo: {
      findOne: jest.Mock<any>;
      save: jest.Mock<any>;
      update: jest.Mock<any>;
      createQueryBuilder: jest.Mock<any>;
    };
    let deletionRequestRepo: {
      findOne: jest.Mock<any>;
      find: jest.Mock<any>;
      create: jest.Mock<any>;
      save: jest.Mock<any>;
      createQueryBuilder: jest.Mock<any>;
    };
    let companyProfileRepo: {
      find: jest.Mock<any>;
      save: jest.Mock<any>;
      createQueryBuilder: jest.Mock<any>;
    };
    let agentIndexingService: {
      indexAgent: jest.Mock<any>;
      removeAgent: jest.Mock<any>;
    };
    let deviceSessionService: {
      deactivateAllUserSessions: jest.Mock<any>;
    };
    let service: AgentAccountService;

    beforeEach(() => {
      userRepo = {
        findOne: jest.fn<any>(),
        save: jest.fn<any>(async (u: unknown) => u),
        update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
        createQueryBuilder: jest.fn<any>(),
      };
      deletionRequestRepo = {
        findOne: jest.fn<any>().mockResolvedValue(null),
        find: jest.fn<any>().mockResolvedValue([]),
        create: jest.fn<any>((d: unknown) => d),
        save: jest.fn<any>(async (d: unknown) => ({ id: 'req-1', ...(d as object) })),
        createQueryBuilder: jest.fn<any>(),
      };
      companyProfileRepo = {
        find: jest.fn<any>().mockResolvedValue([]),
        save: jest.fn<any>(async (p: unknown) => p),
        createQueryBuilder: jest.fn<any>(),
      };
      agentIndexingService = {
        indexAgent: jest.fn<any>().mockResolvedValue(undefined),
        removeAgent: jest.fn<any>().mockResolvedValue(undefined),
      };
      deviceSessionService = {
        deactivateAllUserSessions: jest.fn<any>().mockResolvedValue(undefined),
      };

      service = new AgentAccountService(
        userRepo as unknown as Repository<User>,
        deletionRequestRepo as unknown as Repository<AccountDeletionRequest>,
        companyProfileRepo as unknown as Repository<AgentCompanyProfile>,
        agentIndexingService as unknown as AgentIndexingService,
        deviceSessionService as unknown as DeviceSessionService,
      );
    });

    it('allows an active AGENT to submit a deletion request', async () => {
      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        isActive: true,
        deletedAt: null,
        roles: [UserType.BUYER, UserType.AGENT],
      });

      const res = await service.submitDeletionRequest('agent-1', {
        reason: 'Closing agency',
      });

      expect(res.status).toBe(DeletionRequestStatus.PENDING);
      expect(res.userId).toBe('agent-1');
      expect(res.reason).toBe('Closing agency');
    });

    it('prevents duplicate pending deletion requests', async () => {
      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        isActive: true,
        deletedAt: null,
        roles: [UserType.AGENT],
      });
      deletionRequestRepo.findOne.mockResolvedValue({
        id: 'req-existing',
        status: DeletionRequestStatus.PENDING,
      });

      await expect(
        service.submitDeletionRequest('agent-1', { reason: 'Duplicate' }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects deletion requests from non-Agent users', async () => {
      userRepo.findOne.mockResolvedValue({
        id: 'buyer-1',
        isActive: true,
        deletedAt: null,
        roles: [UserType.BUYER],
      });

      await expect(
        service.submitDeletionRequest('buyer-1', {}),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects a deletion request while keeping the Agent account active', async () => {
      deletionRequestRepo.findOne.mockResolvedValue({
        id: 'req-1',
        userId: 'agent-1',
        status: DeletionRequestStatus.PENDING,
        user: {
          id: 'agent-1',
          firstName: 'John',
          isActive: true,
          roles: [UserType.AGENT],
        },
      });

      const res = await service.rejectDeletionRequest('req-1', 'admin-1', {
        reviewNotes: 'Pending payouts',
      });

      expect(res.status).toBe(DeletionRequestStatus.REJECTED);
      expect(res.reviewedBy).toBe('admin-1');
      expect(userRepo.update).not.toHaveBeenCalled();
      expect(deviceSessionService.deactivateAllUserSessions).not.toHaveBeenCalled();
    });

    it('approves a deletion request by soft-deleting user, hiding profile, and revoking sessions', async () => {
      const profile = {
        id: 'profile-1',
        userId: 'agent-1',
        isActive: true,
        isDeactivated: false,
      };
      deletionRequestRepo.findOne.mockResolvedValue({
        id: 'req-1',
        userId: 'agent-1',
        status: DeletionRequestStatus.PENDING,
        user: {
          id: 'agent-1',
          firstName: 'John',
          isActive: true,
          roles: [UserType.AGENT],
        },
      });
      companyProfileRepo.find.mockResolvedValue([profile]);

      const res = await service.approveDeletionRequest('req-1', 'admin-1', {
        reviewNotes: 'Approved',
      });

      expect(res.status).toBe(DeletionRequestStatus.APPROVED);
      expect(userRepo.update).toHaveBeenCalledWith(
        'agent-1',
        expect.objectContaining({
          isActive: false,
          deletedAt: expect.any(Date),
        }),
      );
      expect(profile.isActive).toBe(false);
      expect(profile.isDeactivated).toBe(true);
      expect(agentIndexingService.removeAgent).toHaveBeenCalledWith('profile-1');
      expect(deviceSessionService.deactivateAllUserSessions).toHaveBeenCalledWith(
        'agent-1',
      );
    });

    it('deactivates and reactivates an Agent account and updates search index eligibility', async () => {
      const user = {
        id: 'agent-1',
        firstName: 'John',
        isActive: true,
        deletedAt: null,
        roles: [UserType.AGENT],
      };
      const profile = {
        id: 'profile-1',
        userId: 'agent-1',
        companyName: 'John Realty',
        profileName: 'john-realty',
        isActive: true,
        isDeactivated: false,
        isVerified: true,
      };
      userRepo.findOne.mockResolvedValue(user);
      companyProfileRepo.find.mockResolvedValue([profile]);

      const deactivated = await service.deactivateAgent('agent-1');
      expect(deactivated.isActive).toBe(false);
      expect(profile.isActive).toBe(false);
      expect(profile.isDeactivated).toBe(true);
      expect(agentIndexingService.removeAgent).toHaveBeenCalledWith('profile-1');
      expect(deviceSessionService.deactivateAllUserSessions).toHaveBeenCalledWith(
        'agent-1',
      );

      const reactivated = await service.activateAgent('agent-1');
      expect(reactivated.isActive).toBe(true);
      expect(profile.isActive).toBe(true);
      expect(profile.isDeactivated).toBe(false);
      expect(agentIndexingService.indexAgent).toHaveBeenCalledWith('profile-1');
    });

    it('refuses to reactivate a soft-deleted Agent account', async () => {
      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        isActive: false,
        deletedAt: new Date(),
        roles: [UserType.AGENT],
      });

      await expect(service.activateAgent('agent-1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('Controllers & RBAC', () => {
    let app: INestApplication;
    let currentUser: { id: string; roles: string[] };
    const mockAgentAccountService = {
      submitDeletionRequest: jest.fn<any>(),
      getMyDeletionRequests: jest.fn<any>(),
      listAgents: jest.fn<any>(),
      listDeletionRequests: jest.fn<any>(),
      approveDeletionRequest: jest.fn<any>(),
      rejectDeletionRequest: jest.fn<any>(),
      deactivateAgent: jest.fn<any>(),
      activateAgent: jest.fn<any>(),
    };

    const agentId = '11111111-1111-4111-8111-111111111111';
    const requestId = '22222222-2222-4222-8222-222222222222';

    beforeEach(async () => {
      jest.clearAllMocks();
      currentUser = { id: agentId, roles: [UserType.AGENT] };

      const moduleRef = await Test.createTestingModule({
        controllers: [AgentAccountController, AdminAgentAccountController],
        providers: [
          RolesGuard,
          { provide: AgentAccountService, useValue: mockAgentAccountService },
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

    it('allows AGENT to submit own deletion request and blocks BUYER with 403', async () => {
      mockAgentAccountService.submitDeletionRequest.mockResolvedValue({
        id: requestId,
        userId: agentId,
        status: DeletionRequestStatus.PENDING,
      });

      await request(app.getHttpServer())
        .post('/agent/account/deletion-request')
        .send({ reason: 'Testing' })
        .expect(201);
      expect(mockAgentAccountService.submitDeletionRequest).toHaveBeenCalledWith(
        agentId,
        { reason: 'Testing' },
      );

      currentUser = { id: 'buyer-1', roles: [UserType.BUYER] };
      await request(app.getHttpServer())
        .post('/agent/account/deletion-request')
        .send({ reason: 'Testing' })
        .expect(403);
    });

    it('blocks AGENT from Admin endpoints with 403 and allows ADMIN', async () => {
      currentUser = { id: agentId, roles: [UserType.AGENT] };
      await request(app.getHttpServer()).get('/admin/agents').expect(403);
      await request(app.getHttpServer())
        .patch(`/admin/agents/${agentId}/deactivate`)
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/admin/agents/deletion-requests/${requestId}/approve`)
        .expect(403);

      currentUser = { id: 'admin-1', roles: [UserType.ADMIN] };
      mockAgentAccountService.listAgents.mockResolvedValue({
        data: [],
        total: 0,
        page: 1,
        limit: 10,
      });
      await request(app.getHttpServer()).get('/admin/agents').expect(200);

      mockAgentAccountService.deactivateAgent.mockResolvedValue({
        id: agentId,
        isActive: false,
      });
      await request(app.getHttpServer())
        .patch(`/admin/agents/${agentId}/deactivate`)
        .expect(200);

      mockAgentAccountService.activateAgent.mockResolvedValue({
        id: agentId,
        isActive: true,
      });
      await request(app.getHttpServer())
        .patch(`/admin/agents/${agentId}/activate`)
        .expect(200);
    });
  });

  describe('JwtStrategy deactivated account enforcement', () => {
    it('blocks deactivated and soft-deleted accounts from protected operations', async () => {
      const config = { get: jest.fn().mockReturnValue('secret') } as unknown as ConfigService;
      const userRepo = { findOne: jest.fn<any>() };
      const strategy = new JwtStrategy(config, userRepo as unknown as Repository<User>);

      userRepo.findOne.mockResolvedValue({ id: 'agent-1', isActive: false, deletedAt: null });
      await expect(
        strategy.validate({ sub: 'agent-1', typ: 'access', roles: ['AGENT'] }),
      ).rejects.toThrow(UnauthorizedException);

      userRepo.findOne.mockResolvedValue({
        id: 'agent-1',
        isActive: true,
        deletedAt: new Date(),
      });
      await expect(
        strategy.validate({ sub: 'agent-1', typ: 'access', roles: ['AGENT'] }),
      ).rejects.toThrow(UnauthorizedException);

      userRepo.findOne.mockResolvedValue({ id: 'agent-1', isActive: true, deletedAt: null });
      const validated = await strategy.validate({
        sub: 'agent-1',
        typ: 'access',
        roles: ['AGENT'],
      });
      expect(validated.id).toBe('agent-1');
    });
  });
});
