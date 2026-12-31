import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { TemplateService } from './template.service';
import { NotificationCategory } from '../enums/notification.enum';

describe('TemplateService (ENQUIRY_RECEIVED Resolution)', () => {
  let templateRepo: {
    findOne: jest.Mock<any>;
    create: jest.Mock<any>;
    save: jest.Mock<any>;
  };
  let cacheManager: {
    get: jest.Mock<any>;
    set: jest.Mock<any>;
    del: jest.Mock<any>;
  };
  let service: TemplateService;

  beforeEach(() => {
    templateRepo = {
      findOne: jest.fn<any>().mockResolvedValue(null),
      create: jest.fn<any>((d: unknown) => d),
      save: jest.fn<any>(async (d: unknown) => ({
        id: 'tpl-enquiry-1',
        ...(d as object),
      })),
    };
    cacheManager = {
      get: jest.fn<any>().mockResolvedValue(null),
      set: jest.fn<any>().mockResolvedValue(undefined),
      del: jest.fn<any>().mockResolvedValue(undefined),
    };

    service = new TemplateService(
      templateRepo as never,
      cacheManager as never,
      {
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as never,
    );
  });

  it('resolves ENQUIRY_RECEIVED from the database when already present', async () => {
    const dbTemplate = {
      id: 'tpl-db-1',
      code: 'ENQUIRY_RECEIVED',
      category: NotificationCategory.ENQUIRY,
      in_app_enabled: true,
      in_app_action_url: '/admin/dashboard/property-enquiry?enquiryId={{enquiry_id}}',
      is_active: true,
    };
    templateRepo.findOne.mockResolvedValueOnce(dbTemplate);

    const result = await service.getByCode('ENQUIRY_RECEIVED');

    expect(result).toEqual(dbTemplate);
    expect(templateRepo.save).not.toHaveBeenCalled();
    expect(cacheManager.set).toHaveBeenCalled();
  });

  it('auto-provisions ENQUIRY_RECEIVED from default config when missing in database', async () => {
    templateRepo.findOne.mockResolvedValueOnce(null);

    const result = await service.getByCode('ENQUIRY_RECEIVED');

    expect(result).toBeTruthy();
    expect(result?.code).toBe('ENQUIRY_RECEIVED');
    expect(result?.in_app_enabled).toBe(true);
    expect(result?.is_active).toBe(true);
    expect(result?.in_app_action_url).toBe(
      '/admin/dashboard/property-enquiry?enquiryId={{enquiry_id}}',
    );
    expect(templateRepo.save).toHaveBeenCalledTimes(1);
    expect(cacheManager.set).toHaveBeenCalled();
  });

  it('returns null when ENQUIRY_RECEIVED exists in database but is inactive', async () => {
    templateRepo.findOne.mockResolvedValueOnce({
      id: 'tpl-db-1',
      code: 'ENQUIRY_RECEIVED',
      is_active: false,
    });

    const result = await service.getByCode('ENQUIRY_RECEIVED');

    expect(result).toBeNull();
    expect(templateRepo.save).not.toHaveBeenCalled();
  });

  it('returns null for unknown template codes', async () => {
    templateRepo.findOne.mockResolvedValueOnce(null);

    const result = await service.getByCode('NON_EXISTENT_TEMPLATE');

    expect(result).toBeNull();
    expect(templateRepo.save).not.toHaveBeenCalled();
  });
});
