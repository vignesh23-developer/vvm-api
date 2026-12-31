import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { NotificationService } from './notification.service';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationEntityType,
} from '../enums/notification.enum';

describe('NotificationService (Enquiry Read & Badge Counts)', () => {
  let notificationRepo: {
    findOne: jest.Mock<any>;
    create: jest.Mock<any>;
    save: jest.Mock<any>;
    update: jest.Mock<any>;
    count: jest.Mock<any>;
    createQueryBuilder: jest.Mock<any>;
  };
  let enquiryRepo: {
    createQueryBuilder: jest.Mock<any>;
  };
  let walletRepo: { findOne: jest.Mock<any> };
  let subscriptionRepo: {
    findOne: jest.Mock<any>;
    createQueryBuilder: jest.Mock<any>;
  };
  let templateService: {
    getByCode: jest.Mock<any>;
    getEnabledChannels: jest.Mock<any>;
    renderTemplate: jest.Mock<any>;
    substituteVariables: jest.Mock<any>;
  };
  let preferenceService: {
    getAllowedChannels: jest.Mock<any>;
  };
  let quotaService: {
    canSend: jest.Mock<any>;
  };
  let eventEmitterService: {
    sendToUser: jest.Mock<any>;
  };
  let service: NotificationService;

  beforeEach(() => {
    notificationRepo = {
      findOne: jest.fn<any>().mockResolvedValue(null),
      create: jest.fn<any>((d: unknown) => d),
      save: jest.fn<any>(async (d: unknown) => ({ id: 'notif-1', ...(d as object) })),
      update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
      count: jest.fn<any>().mockResolvedValue(2),
      createQueryBuilder: jest.fn<any>(),
    };

    const enquiryQb = {
      where: jest.fn<any>().mockReturnThis(),
      andWhere: jest.fn<any>().mockReturnThis(),
      getCount: jest.fn<any>().mockResolvedValue(3),
    };
    enquiryRepo = {
      createQueryBuilder: jest.fn<any>().mockReturnValue(enquiryQb),
    };

    walletRepo = { findOne: jest.fn<any>().mockResolvedValue({ balance: 100 }) };
    subscriptionRepo = {
      findOne: jest.fn<any>().mockResolvedValue(null),
      createQueryBuilder: jest.fn<any>().mockReturnValue({
        where: jest.fn<any>().mockReturnThis(),
        andWhere: jest.fn<any>().mockReturnThis(),
        orderBy: jest.fn<any>().mockReturnThis(),
        getOne: jest.fn<any>().mockResolvedValue(null),
      }),
    };
    templateService = {
      getByCode: jest.fn<any>().mockResolvedValue({
        id: 'tpl-1',
        code: 'ENQUIRY_RECEIVED',
        category: NotificationCategory.ENQUIRY,
        in_app_title: 'New Enquiry!',
        in_app_body: 'Enquiry from {{buyer_name}}',
        in_app_action_url: '/admin/dashboard/property-enquiry?enquiryId={{enquiry_id}}',
      }),
      getEnabledChannels: jest.fn<any>().mockReturnValue([NotificationChannel.IN_APP]),
      renderTemplate: jest.fn<any>().mockReturnValue({
        title: 'New Enquiry',
        message: 'You received a new enquiry',
      }),
      substituteVariables: jest.fn<any>((text: string) => text),
    };
    preferenceService = {
      getAllowedChannels: jest.fn<any>().mockResolvedValue([NotificationChannel.IN_APP]),
    };
    quotaService = {
      canSend: jest.fn<any>().mockResolvedValue({ allowed: true }),
    };
    eventEmitterService = {
      sendToUser: jest.fn<any>(),
    };

    service = new NotificationService(
      notificationRepo as never,
      {
        create: jest.fn<any>((d: unknown) => d),
        save: jest.fn<any>(async (d: unknown) => d),
      } as never,
      enquiryRepo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      walletRepo as never,
      subscriptionRepo as never,
      {} as never,
      templateService as never,
      quotaService as never,
      preferenceService as never,
      {} as never,
      eventEmitterService as never,
      {} as never,
      {} as never,
      {} as never,
      {
        setContext: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as never,
    );
  });

  it('creates an unread ENQUIRY_RECEIVED notification with action_url and enquiry metadata', async () => {
    const result = await service.send({
      userId: 'agent-1',
      templateCode: 'ENQUIRY_RECEIVED',
      entityType: NotificationEntityType.ENQUIRY,
      entityId: 'enq-1',
      variables: {
        enquiry_type: 'property',
        buyer_name: 'Buyer One',
        property_title: 'Test Villa',
        enquiry_id: 'enq-1',
        created_at: '2026-12-31T10:00:00.000Z',
        action_url: '/admin/dashboard/property-enquiry?enquiryId=enq-1',
      },
    });

    expect(result.success).toBe(true);
    expect(notificationRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'agent-1',
        entity_type: NotificationEntityType.ENQUIRY,
        entity_id: 'enq-1',
        is_read: false,
        action_url: '/admin/dashboard/property-enquiry?enquiryId=enq-1',
        data: expect.objectContaining({
          enquiry_type: 'property',
          buyer_name: 'Buyer One',
          property_title: 'Test Villa',
          enquiry_id: 'enq-1',
          created_at: '2026-12-31T10:00:00.000Z',
        }),
      }),
    );
  });

  it('enforces ownership on markAsRead and returns unread notification count', async () => {
    notificationRepo.update.mockResolvedValueOnce({ affected: 0 });
    const denied = await service.markAsRead('notif-1', 'other-agent-2');
    expect(denied).toBe(false);
    expect(notificationRepo.update).toHaveBeenCalledWith(
      { id: 'notif-1', user_id: 'other-agent-2' },
      { is_read: true, read_at: expect.any(Date) },
    );
    expect(eventEmitterService.sendToUser).not.toHaveBeenCalled();

    const unread = await service.getUnreadCount('agent-1');
    expect(unread).toBe(2);
  });

  it('deduplicates ENQUIRY_RECEIVED notifications for the same enquiry and user', async () => {
    notificationRepo.findOne.mockResolvedValueOnce({
      id: 'existing-notif-1',
      channels_sent: [NotificationChannel.IN_APP],
    });

    const result = await service.send({
      userId: 'agent-1',
      templateCode: 'ENQUIRY_RECEIVED',
      entityType: NotificationEntityType.ENQUIRY,
      entityId: 'enq-1',
      data: { propertyTitle: 'Villa' },
    });

    expect(result.success).toBe(true);
    expect(result.notificationId).toBe('existing-notif-1');
    expect(notificationRepo.save).not.toHaveBeenCalled();
  });

  it('counts unread enquiries (e.is_read = false) for AGENT badges', async () => {
    const badges = await service.getBadgeCounts('agent-1', ['AGENT']);

    const qb = enquiryRepo.createQueryBuilder.mock.results[0].value as {
      where: jest.Mock<any>;
    };
    expect(qb.where).toHaveBeenCalledWith('e.is_read = :isRead', { isRead: false });
    expect(badges).toMatchObject({
      role: 'AGENT',
      agent: {
        role: 'AGENT',
        notifications: 2,
        newEnquiries: 3,
      },
    });
  });

  it('persists is_read on markAsRead and emits SSE badge_update', async () => {
    jest.spyOn(service, 'getBadgeCounts').mockResolvedValue({
      role: 'AGENT',
      agent: {
        role: 'AGENT',
        notifications: 1,
        newEnquiries: 2,
        walletBalance: 100,
        subscriptionDaysRemaining: 0,
        subscriptionExpiringSoon: false,
      },
    });

    const updated = await service.markAsRead('notif-1', 'agent-1');

    expect(updated).toBe(true);
    expect(notificationRepo.update).toHaveBeenCalledWith(
      { id: 'notif-1', user_id: 'agent-1' },
      { is_read: true, read_at: expect.any(Date) },
    );
    expect(eventEmitterService.sendToUser).toHaveBeenCalledWith(
      'agent-1',
      expect.objectContaining({
        event: 'badge_update',
        data: expect.objectContaining({
          role: 'AGENT',
          agent: expect.objectContaining({
            notifications: 1,
            newEnquiries: 2,
          }),
        }),
      }),
    );
  });
});
