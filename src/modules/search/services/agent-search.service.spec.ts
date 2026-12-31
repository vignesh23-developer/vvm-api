import { Repository } from 'typeorm';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AgentSearchService } from './agent-search.service';
import { ElasticsearchService } from './elasticsearch.service';
import { AgentCompanyProfile } from '../../users/entities/agent-company-profile.entity';
import { AgentSortBy } from '../dto/agent-search.dto';

describe('AgentSearchService (PostgreSQL fallback)', () => {
  let elasticsearchService: {
    getIndexName: jest.Mock<any>;
    isAvailable: jest.Mock<any>;
    search: jest.Mock<any>;
  };
  let queryBuilder: {
    innerJoin: jest.Mock<any>;
    where: jest.Mock<any>;
    andWhere: jest.Mock<any>;
    orderBy: jest.Mock<any>;
    addOrderBy: jest.Mock<any>;
    skip: jest.Mock<any>;
    take: jest.Mock<any>;
    getManyAndCount: jest.Mock<any>;
    getMany: jest.Mock<any>;
  };
  let agentRepository: {
    createQueryBuilder: jest.Mock<any>;
    find: jest.Mock<any>;
  };
  let service: AgentSearchService;

  beforeEach(() => {
    elasticsearchService = {
      getIndexName: jest.fn<any>().mockReturnValue('vvm_dev_agents'),
      isAvailable: jest.fn<any>().mockReturnValue(false),
      search: jest.fn<any>(),
    };

    queryBuilder = {
      innerJoin: jest.fn<any>(),
      where: jest.fn<any>(),
      andWhere: jest.fn<any>(),
      orderBy: jest.fn<any>(),
      addOrderBy: jest.fn<any>(),
      skip: jest.fn<any>(),
      take: jest.fn<any>(),
      getManyAndCount: jest.fn<any>(),
      getMany: jest.fn<any>(),
    };
    queryBuilder.innerJoin.mockReturnValue(queryBuilder);
    queryBuilder.where.mockReturnValue(queryBuilder);
    queryBuilder.andWhere.mockReturnValue(queryBuilder);
    queryBuilder.orderBy.mockReturnValue(queryBuilder);
    queryBuilder.addOrderBy.mockReturnValue(queryBuilder);
    queryBuilder.skip.mockReturnValue(queryBuilder);
    queryBuilder.take.mockReturnValue(queryBuilder);

    agentRepository = {
      createQueryBuilder: jest.fn<any>().mockReturnValue(queryBuilder),
      find: jest.fn<any>().mockResolvedValue([]),
    };

    service = new AgentSearchService(
      elasticsearchService as unknown as ElasticsearchService,
      agentRepository as unknown as Repository<AgentCompanyProfile>,
    );
  });

  it('queries PostgreSQL and returns eligible agents when Elasticsearch is disabled', async () => {
    const now = new Date('2026-12-30T10:00:00.000Z');
    queryBuilder.getManyAndCount.mockResolvedValue([
      [
        {
          id: 'agent-profile-1',
          profileName: 'sethu-realty',
          companyName: 'Sethu Realty',
          shortTitle: 'Trusted Agents',
          description: 'Residential & commercial',
          companyLogo: null,
          gstNumber: null,
          contact_name: 'Sethu',
          contact_phone: '+919876543210',
          contact_email: 'sethu@example.com',
          userId: 'user-1',
          door_number: '12',
          street_name: 'Main Rd',
          address_line: 'Anna Nagar',
          city: 'Chennai',
          district: 'Chennai',
          state: 'Tamil Nadu',
          postal_code: '600040',
          country: 'India',
          latitude: 13.0827,
          longitude: 80.2707,
          isDeactivated: false,
          isActive: true,
          isVerified: true,
          expiryDate: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
      1,
    ]);

    const result = await service.search({
      page: 1,
      limit: 10,
      city: 'Chennai',
      sort: AgentSortBy.NAME_ASC,
    });

    expect(result.statusCode).toBe(200);
    expect(result.data.total).toBe(1);
    expect(result.data.data).toHaveLength(1);
    expect(result.data.data[0].companyName).toBe('Sethu Realty');
    expect(result.data.data[0].isVerified).toBe(true);
    expect(queryBuilder.where).toHaveBeenCalledWith('agent.isActive = :isActive', {
      isActive: true,
    });
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'agent.isDeactivated = :isDeactivated',
      { isDeactivated: false },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('agent.city = :city', {
      city: 'Chennai',
    });
    expect(queryBuilder.addOrderBy).toHaveBeenCalledWith('agent.companyName', 'ASC');
  });

  it('uses Elasticsearch when available and transforms hits to API format', async () => {
    elasticsearchService.isAvailable.mockReturnValue(true);
    elasticsearchService.search.mockResolvedValue({
      total: 1,
      hits: [
        {
          _id: 'es-agent-1',
          _score: 1.5,
          _source: {
            id: 'es-agent-1',
            profile_name: 'es-realty',
            company_name: 'ES Realty',
            city: 'Chennai',
            is_active: true,
            is_deactivated: false,
            is_verified: true,
            created_at: '2026-12-30T10:00:00.000Z',
            updated_at: '2026-12-30T10:00:00.000Z',
          },
        },
      ],
    });

    const result = await service.search({ page: 1, limit: 10, q: 'ES Realty' });

    expect(result.statusCode).toBe(200);
    expect(result.data.total).toBe(1);
    expect(result.data.data[0].companyName).toBe('ES Realty');
    expect(elasticsearchService.search).toHaveBeenCalledTimes(1);
    expect(agentRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('falls back to PostgreSQL when Elasticsearch throws at runtime', async () => {
    elasticsearchService.isAvailable.mockReturnValue(true);
    elasticsearchService.search.mockRejectedValue(new Error('ES connection refused'));
    queryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

    const result = await service.search({ page: 1, limit: 10 });

    expect(result.statusCode).toBe(200);
    expect(result.data.total).toBe(0);
    expect(agentRepository.createQueryBuilder).toHaveBeenCalledWith('agent');
  });
});
