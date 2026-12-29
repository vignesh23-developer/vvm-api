import { NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PropertyCategoryFeatureMappingsService } from './property-category-feature-mappings.service';
import { PropertyCategoryFeatureMapping } from '../../entities/property-category-feature-mapping.entity';
import { PropertyCategory } from '../../entities/property-category.entity';
import { FeatureCategory } from '../../entities/feature-category.entity';

describe('PropertyCategoryFeatureMappingsService', () => {
  let mappingRepo: { find: jest.Mock<any> };
  let propertyCategoryRepo: { findOne: jest.Mock<any> };
  let featureCategoryRepo: { find: jest.Mock<any> };
  let service: PropertyCategoryFeatureMappingsService;

  beforeEach(() => {
    mappingRepo = { find: jest.fn<any>() };
    propertyCategoryRepo = { findOne: jest.fn<any>() };
    featureCategoryRepo = { find: jest.fn<any>() };

    service = new PropertyCategoryFeatureMappingsService(
      mappingRepo as unknown as Repository<PropertyCategoryFeatureMapping>,
      propertyCategoryRepo as unknown as Repository<PropertyCategory>,
      featureCategoryRepo as unknown as Repository<FeatureCategory>,
      {} as DataSource,
    );
  });

  it('returns mapped features and options for a valid property category', async () => {
    const categoryId = 'cat-house-1';
    propertyCategoryRepo.findOne.mockResolvedValue({
      id: categoryId,
      name: 'House',
    });
    mappingRepo.find.mockResolvedValue([
      {
        property_category_id: categoryId,
        feature_category_id: 'feat-bhk-1',
        is_active: true,
      },
    ]);
    featureCategoryRepo.find.mockResolvedValue([
      {
        id: 'feat-bhk-1',
        name: 'BHK Configuration',
        code: 'BHK',
        description: null,
        input_type: 'single_select',
        is_mandatory: false,
        is_filterable: true,
        sort_order: 1,
        group: { id: 'grp-1', name: 'Basic Details', sort_order: 1 },
        options: [
          {
            id: 'opt-1',
            name: '2 BHK',
            value: '2_BHK',
            icon: null,
            sort_order: 2,
            is_active: true,
          },
        ],
      },
    ]);

    const result = await service.getBatch(categoryId);

    expect(result.property_category_id).toBe(categoryId);
    expect(result.property_category_name).toBe('House');
    expect(result.mappings).toHaveLength(1);
    expect(result.mappings[0].feature_category_code).toBe('BHK');
    expect(result.mappings[0].options).toHaveLength(1);
  });

  it('throws NotFoundException when property category does not exist', async () => {
    propertyCategoryRepo.findOne.mockResolvedValue(null);

    await expect(service.getBatch('missing-category-id')).rejects.toThrow(
      NotFoundException,
    );
  });
});
