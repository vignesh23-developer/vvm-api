import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PropertyService } from './property.service';

describe('PropertyService category validation', () => {
  it('throws BadRequestException when property_category_id does not exist', async () => {
    const propertyCategoryRepo = {
      findOne: jest.fn<any>().mockResolvedValue(null),
    };

    const service = Object.create(PropertyService.prototype) as PropertyService;
    (service as any).propertyCategoryRepo = propertyCategoryRepo;

    await expect(
      (service as any).applyCategoryFieldRules(
        { title: 'Test House', property_category_id: 'nonexistent-id' },
        'nonexistent-id',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('resolves valid category name and applies non-layout rules for House', async () => {
    const propertyCategoryRepo = {
      findOne: jest.fn<any>().mockResolvedValue({ id: 'house-id', name: 'House' }),
    };

    const service = Object.create(PropertyService.prototype) as PropertyService;
    (service as any).propertyCategoryRepo = propertyCategoryRepo;

    const dto: any = { title: 'Test House', property_category_id: 'house-id' };
    const result = await (service as any).applyCategoryFieldRules(dto, 'house-id');

    expect(result.project_status).toBe('CURRENT');
    expect(result.layout_price_min).toBeNull();
  });
});
