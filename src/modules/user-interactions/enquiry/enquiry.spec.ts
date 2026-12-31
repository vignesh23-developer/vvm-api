import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  INestApplication,
  ValidationPipe
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EnquiryService } from './services/enquiry.service';
import { EnquiryController } from './enquiry.controller';
import { EnquiryStatus } from './enums/enquiry-status.enum';
import { Enquiry } from '../entities/enquiry.entity';
import { Property } from '../../property/entities/properties.entity';
import { Ad } from '../../ads/entities/ad.entity';
import { User } from '../../users/entities/user.entity';
import { UserType } from '../../users/enums/usertype';
import { EntityType } from '../../search/saved-search/dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';

describe('Buyer Enquiry Status Management', () => {
  describe('EnquiryService', () => {
    let enquiryRepo: {
      create: jest.Mock<any>;
      save: jest.Mock<any>;
      findOne: jest.Mock<any>;
      update: jest.Mock<any>;
    };
    let propertyRepo: {
      increment: jest.Mock<any>;
      findOne: jest.Mock<any>;
    };
    let adsRepo: {
      increment: jest.Mock<any>;
      findOne: jest.Mock<any>;
    };
    let notificationService: {
      send: jest.Mock<any>;
      markEnquiryNotificationsAsRead: jest.Mock<any>;
      emitBadgeUpdate: jest.Mock<any>;
    };
    let service: EnquiryService;

    beforeEach(() => {
      enquiryRepo = {
        create: jest.fn<any>((d: unknown) => d),
        save: jest.fn<any>(async (d: unknown) => ({ id: 'enq-1', ...(d as object) })),
        findOne: jest.fn<any>(),
        update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
      };
      propertyRepo = {
        increment: jest.fn<any>().mockResolvedValue(undefined),
        findOne: jest.fn<any>().mockResolvedValue({
          id: 'prop-1',
          title: 'Test Property',
          owner_id: 'agent-1',
        }),
      };
      adsRepo = {
        increment: jest.fn<any>().mockResolvedValue(undefined),
        findOne: jest.fn<any>().mockResolvedValue({
          id: 'ad-1',
          title: 'Test Ad',
          owner_id: 'agent-1',
        }),
      };
      notificationService = {
        send: jest.fn<any>().mockResolvedValue({ success: true }),
        markEnquiryNotificationsAsRead: jest.fn<any>().mockResolvedValue(1),
        emitBadgeUpdate: jest.fn<any>().mockResolvedValue(undefined),
      };

      service = new EnquiryService(
        enquiryRepo as unknown as Repository<Enquiry>,
        propertyRepo as unknown as Repository<Property>,
        adsRepo as unknown as Repository<Ad>,
        { findOne: jest.fn<any>().mockResolvedValue(null) } as unknown as Repository<User>,
        { updateProperty: jest.fn<any>().mockResolvedValue(undefined) } as never,
        { updateAd: jest.fn<any>().mockResolvedValue(undefined) } as never,
        notificationService as never,
      );
    });

    it('sets default status to NEW_LEAD when creating an enquiry', async () => {
      const created = await service.create(
        {
          entity_type: EntityType.PROPERTY,
          entity_id: 'prop-1',
          name: 'Buyer One',
          email: 'buyer@example.com',
          message: 'Interested in this property',
        },
        'buyer-1',
      );

      expect(created.status).toBe(EnquiryStatus.NEW_LEAD);
      expect(created.is_read).toBe(false);
      expect(notificationService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'agent-1',
          templateCode: 'ENQUIRY_RECEIVED',
          entityId: 'enq-1',
          variables: expect.objectContaining({
            enquiry_type: EntityType.PROPERTY,
            buyer_name: 'Buyer One',
            property_title: 'Test Property',
            enquiry_id: 'enq-1',
            created_at: expect.any(String),
            action_url: '/admin/dashboard/property-enquiry?enquiryId=enq-1',
          }),
        }),
      );
      expect(notificationService.emitBadgeUpdate).toHaveBeenCalledWith('agent-1');
    });

    it('sends ENQUIRY_RECEIVED notification and emits badge update for AD enquiries', async () => {
      const created = await service.create(
        {
          entity_type: EntityType.AD,
          entity_id: 'ad-1',
          name: 'Buyer Two',
          email: 'buyer2@example.com',
          message: 'Interested in this ad',
        },
        'buyer-2',
      );

      expect(created.status).toBe(EnquiryStatus.NEW_LEAD);
      expect(created.is_read).toBe(false);
      expect(notificationService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'agent-1',
          templateCode: 'ENQUIRY_RECEIVED',
          entityId: 'enq-1',
          variables: expect.objectContaining({
            enquiry_type: EntityType.AD,
            buyer_name: 'Buyer Two',
            property_title: 'Test Ad',
            enquiry_id: 'enq-1',
            created_at: expect.any(String),
            action_url: '/admin/dashboard/property-enquiry?enquiryId=enq-1',
          }),
        }),
      );
      expect(notificationService.emitBadgeUpdate).toHaveBeenCalledWith('agent-1');
    });

    it('marks enquiry and related notifications as read once when opened by owning Agent', async () => {
      const unreadEnquiry = {
        id: 'enq-1',
        user_id: 'buyer-1',
        entity_type: EntityType.PROPERTY,
        entity_id: 'prop-1',
        status: EnquiryStatus.NEW_LEAD,
        is_read: false,
        read_at: null,
        user: { id: 'buyer-1', firstName: 'Buyer', password: 'secret' },
      };
      enquiryRepo.findOne.mockResolvedValueOnce(unreadEnquiry);

      const firstView = await service.findOne(
        'enq-1',
        { id: 'agent-1', roles: [UserType.AGENT] },
        true,
      );

      expect(firstView.is_read).toBe(true);
      expect(firstView.read_at).toBeInstanceOf(Date);
      expect((firstView.user as any)?.password).toBeUndefined();
      expect(enquiryRepo.update).toHaveBeenCalledWith(
        'enq-1',
        expect.objectContaining({ is_read: true, read_at: expect.any(Date) }),
      );
      expect(notificationService.markEnquiryNotificationsAsRead).toHaveBeenCalledWith(
        'enq-1',
        'agent-1',
      );

      enquiryRepo.update.mockClear();
      notificationService.markEnquiryNotificationsAsRead.mockClear();

      enquiryRepo.findOne.mockResolvedValueOnce({
        ...unreadEnquiry,
        is_read: true,
        read_at: new Date('2026-01-01T00:00:00.000Z'),
      });

      await service.findOne('enq-1', { id: 'agent-1', roles: [UserType.AGENT] }, true);

      expect(enquiryRepo.update).not.toHaveBeenCalled();
      expect(notificationService.markEnquiryNotificationsAsRead).not.toHaveBeenCalled();
    });

    it('does not mark enquiry as read when opened by the submitting Buyer and blocks other Agents', async () => {
      enquiryRepo.findOne.mockResolvedValueOnce({
        id: 'enq-1',
        user_id: 'buyer-1',
        entity_type: EntityType.PROPERTY,
        entity_id: 'prop-1',
        status: EnquiryStatus.NEW_LEAD,
        is_read: false,
        read_at: null,
      });

      const buyerView = await service.findOne(
        'enq-1',
        { id: 'buyer-1', roles: [UserType.BUYER] },
        true,
      );

      expect(buyerView.is_read).toBe(false);
      expect(enquiryRepo.update).not.toHaveBeenCalled();
      expect(notificationService.markEnquiryNotificationsAsRead).not.toHaveBeenCalled();

      enquiryRepo.findOne.mockResolvedValueOnce({
        id: 'enq-1',
        user_id: 'buyer-1',
        entity_type: EntityType.PROPERTY,
        entity_id: 'prop-1',
        status: EnquiryStatus.NEW_LEAD,
        is_read: false,
        read_at: null,
      });

      await expect(
        service.findOne('enq-1', { id: 'other-agent-2', roles: [UserType.AGENT] }, true),
      ).rejects.toThrow(ForbiddenException);
    });

    it('marks enquiry as read via markAsRead for owning Agent', async () => {
      enquiryRepo.findOne.mockResolvedValueOnce({
        id: 'enq-1',
        user_id: 'buyer-1',
        entity_type: EntityType.AD,
        entity_id: 'ad-1',
        status: EnquiryStatus.NEW_LEAD,
        is_read: false,
        read_at: null,
      });

      const result = await service.markAsRead('enq-1', {
        id: 'agent-1',
        roles: [UserType.AGENT],
      });

      expect(result.is_read).toBe(true);
      expect(result.read_at).toBeInstanceOf(Date);
      expect(enquiryRepo.update).toHaveBeenCalledWith(
        'enq-1',
        expect.objectContaining({ is_read: true, read_at: expect.any(Date) }),
      );
      expect(notificationService.markEnquiryNotificationsAsRead).toHaveBeenCalledWith(
        'enq-1',
        'agent-1',
      );
    });

    it('allows owning Agent to update enquiry status across all five allowed values without exposing password', async () => {
      const storedEnquiry = {
        id: 'enq-1',
        entity_type: EntityType.PROPERTY,
        entity_id: 'prop-1',
        status: EnquiryStatus.NEW_LEAD,
      };

      for (const status of Object.values(EnquiryStatus)) {
        enquiryRepo.findOne
          .mockResolvedValueOnce(storedEnquiry)
          .mockResolvedValueOnce({
            ...storedEnquiry,
            status,
            user: { id: 'buyer-1', firstName: 'Buyer', password: 'secret' },
          });

        const updated = await service.updateStatus('enq-1', status, {
          id: 'agent-1',
          roles: [UserType.AGENT],
        });

        expect(updated?.status).toBe(status);
        expect((updated?.user as any)?.password).toBeUndefined();
      }
    });

    it('allows ADMIN to update any enquiry status', async () => {
      enquiryRepo.findOne
        .mockResolvedValueOnce({
          id: 'enq-1',
          entity_type: EntityType.AD,
          entity_id: 'ad-1',
          status: EnquiryStatus.NEW_LEAD,
        })
        .mockResolvedValueOnce({
          id: 'enq-1',
          status: EnquiryStatus.FOLLOW_UP,
        });

      const updated = await service.updateStatus('enq-1', EnquiryStatus.FOLLOW_UP, {
        id: 'admin-1',
        roles: [UserType.ADMIN],
      });

      expect(updated?.status).toBe(EnquiryStatus.FOLLOW_UP);
    });

    it('rejects invalid enquiry statuses with BadRequestException', async () => {
      await expect(
        service.updateStatus('enq-1', 'INVALID_STATUS', {
          id: 'agent-1',
          roles: [UserType.AGENT],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(enquiryRepo.update).not.toHaveBeenCalled();
    });

    it('blocks unauthorized users and other agents from updating an enquiry', async () => {
      enquiryRepo.findOne.mockResolvedValue({
        id: 'enq-1',
        entity_type: EntityType.PROPERTY,
        entity_id: 'prop-1',
        status: EnquiryStatus.NEW_LEAD,
      });

      await expect(
        service.updateStatus('enq-1', EnquiryStatus.ATTEMPT_CALL, {
          id: 'other-agent-2',
          roles: [UserType.AGENT],
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.updateStatus('enq-1', EnquiryStatus.ATTEMPT_CALL, {
          id: 'buyer-1',
          roles: [UserType.BUYER],
        }),
      ).rejects.toThrow(ForbiddenException);

      expect(enquiryRepo.update).not.toHaveBeenCalled();
    });
  });

  describe('EnquiryController HTTP validation & access control', () => {
    let app: INestApplication;
    let currentUser: { id: string; roles: string[] };
    const mockEnquiryService = {
      updateStatus: jest.fn<any>(),
      markAsRead: jest.fn<any>(),
    };

    const enquiryId = '11111111-1111-4111-8111-111111111111';

    beforeEach(async () => {
      jest.clearAllMocks();
      currentUser = { id: 'agent-1', roles: [UserType.AGENT] };

      const moduleRef = await Test.createTestingModule({
        controllers: [EnquiryController],
        providers: [{ provide: EnquiryService, useValue: mockEnquiryService }],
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
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          transform: true,
          forbidNonWhitelisted: false,
        }),
      );
      await app.init();
    });

    afterEach(async () => {
      await app.close();
    });

    it('rejects invalid status with 400 Bad Request', async () => {
      await request(app.getHttpServer())
        .patch(`/user-interactions/enquiries/${enquiryId}/status`)
        .send({ status: 'UNKNOWN' })
        .expect(400);

      expect(mockEnquiryService.updateStatus).not.toHaveBeenCalled();
    });

    it('updates status via PATCH /user-interactions/enquiries/:id/status with access check enabled', async () => {
      mockEnquiryService.updateStatus.mockResolvedValue({
        id: enquiryId,
        status: EnquiryStatus.ATTEMPT_CALL,
      });

      await request(app.getHttpServer())
        .patch(`/user-interactions/enquiries/${enquiryId}/status`)
        .send({ status: EnquiryStatus.ATTEMPT_CALL })
        .expect(200)
        .expect((res) => {
          expect(res.body.status).toBe(EnquiryStatus.ATTEMPT_CALL);
        });

      expect(mockEnquiryService.updateStatus).toHaveBeenCalledWith(
        enquiryId,
        EnquiryStatus.ATTEMPT_CALL,
        currentUser,
        true,
      );
    });

    it('marks enquiry as read via PATCH /user-interactions/enquiries/:id/read', async () => {
      mockEnquiryService.markAsRead.mockResolvedValue({
        id: enquiryId,
        status: EnquiryStatus.NEW_LEAD,
        is_read: true,
        read_at: '2026-01-01T00:00:00.000Z',
      });

      await request(app.getHttpServer())
        .patch(`/user-interactions/enquiries/${enquiryId}/read`)
        .expect(200)
        .expect((res) => {
          expect(res.body.is_read).toBe(true);
        });

      expect(mockEnquiryService.markAsRead).toHaveBeenCalledWith(enquiryId, currentUser);
    });
  });
});
