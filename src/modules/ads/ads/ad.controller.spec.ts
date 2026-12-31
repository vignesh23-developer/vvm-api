import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AdController } from './ad.controller';
import { AdService } from './services/ad.service';
import { AdImageGenerationService } from './services/ad-image-generation.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { UserType } from '../../users/enums/usertype';
import { AgentTrialService } from '../../users/agent-trial/services/agent-trial.service';
import { AgentTrialFeatureGuard } from '../../users/agent-trial/guards/agent-trial-feature.guard';

describe('AdController POST /ads RBAC', () => {
  let app: INestApplication;
  let currentUser: { id: string; roles: string[] };
  const mockAdService = {
    create: jest.fn<AdService['create']>(),
  };
  const mockAdImageGenerationService = {
    generate: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    currentUser = { id: 'user-1', roles: [UserType.BUYER] };

    const moduleRef = await Test.createTestingModule({
      controllers: [AdController],
      providers: [
        RolesGuard,
        AgentTrialFeatureGuard,
        {
          provide: AgentTrialService,
          useValue: {
            checkFeatureAccess: jest.fn<any>().mockResolvedValue({ allowed: true }),
          },
        },
        { provide: AdService, useValue: mockAdService },
        {
          provide: AdImageGenerationService,
          useValue: mockAdImageGenerationService,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.user = currentUser;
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

  const payload = {
    title: 'Local Service Ad',
    description: 'Professional painting service',
    category_id: '550e8400-e29b-41d4-a716-446655440000',
    price: 1500,
    city: 'Chennai',
    district: 'Chennai',
    state: 'Tamil Nadu',
    postal_code: '600001',
    country: 'India',
  };

  it('returns 403 Forbidden when a BUYER calls POST /ads', async () => {
    currentUser = { id: 'buyer-1', roles: [UserType.BUYER] };

    await request(app.getHttpServer())
      .post('/ads')
      .send(payload)
      .expect(403);

    expect(mockAdService.create).not.toHaveBeenCalled();
  });

  it('allows an AGENT to create an ad via POST /ads', async () => {
    currentUser = { id: 'agent-1', roles: [UserType.AGENT] };
    mockAdService.create.mockResolvedValue({ id: 'ad-1', ...payload } as never);

    await request(app.getHttpServer())
      .post('/ads')
      .send(payload)
      .expect(201);

    expect(mockAdService.create).toHaveBeenCalledWith(payload, 'agent-1');
  });

  it('allows a SERVICE_PROVIDER to create an ad via POST /ads', async () => {
    currentUser = { id: 'provider-1', roles: [UserType.SERVICE_PROVIDER] };
    mockAdService.create.mockResolvedValue({ id: 'ad-2', ...payload } as never);

    await request(app.getHttpServer())
      .post('/ads')
      .send(payload)
      .expect(201);

    expect(mockAdService.create).toHaveBeenCalledWith(payload, 'provider-1');
  });
});
