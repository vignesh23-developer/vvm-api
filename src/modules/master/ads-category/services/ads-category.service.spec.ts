import { Repository } from 'typeorm';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AdsCategoryService } from './ads-category.service';
import { AdCategory } from '../../entities/ad-category.entity';

describe('AdsCategoryService', () => {
  let repo: { findAndCount: jest.Mock<any> };
  let service: AdsCategoryService;

  beforeEach(() => {
    repo = { findAndCount: jest.fn<any>() };
    service = new AdsCategoryService(repo as unknown as Repository<AdCategory>);
  });

  it('returns active ad categories sorted by sort_order and name', async () => {
    const now = new Date();
    repo.findAndCount.mockResolvedValue([
      [
        {
          id: 'ad-cat-1',
          name: 'Paints',
          description: 'Painting services',
          is_active: true,
          sort_order: 1,
          created_at: now,
          updated_at: now,
        },
      ],
      1,
    ]);

    const result = await service.findAll(true, 1, 10);

    expect(repo.findAndCount).toHaveBeenCalledWith({
      where: { is_active: true },
      order: { sort_order: 'ASC', name: 'ASC' },
      skip: 0,
      take: 10,
    });
    expect(result.total).toBe(1);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].name).toBe('Paints');
    expect(result.data[0].isActive).toBe(true);
  });
});
