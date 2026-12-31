import { Repository } from 'typeorm';
import { describe, expect, it, jest } from '@jest/globals';
import { ProfileService } from './profile.service';
import { User } from '../../entities';
import { UserType } from '../../enums/usertype';

describe('ProfileService.getProfile', () => {
  function createService(isKycVerified: boolean) {
    const userRepository = {
      findOne: jest.fn<any>().mockResolvedValue({
        id: 'agent-1',
        email: 'agent@example.com',
        password: 'hashed-password',
        firstName: 'Test',
        lastName: 'Agent',
        roles: [UserType.BUYER, UserType.AGENT],
        isActive: true,
        isKycVerified,
      }),
    };

    return new ProfileService(
      userRepository as unknown as Repository<User>,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('returns unverified KYC status without password or bypass flags', async () => {
    const service = createService(false);

    const profile = await service.getProfile('agent-1');
    expect(profile.isKycVerified).toBe(false);
    expect((profile as any).password).toBeUndefined();
    expect((profile as any).localKycBypass).toBeUndefined();
  });

  it('returns verified KYC status when user is genuinely verified', async () => {
    const service = createService(true);

    const profile = await service.getProfile('agent-1');
    expect(profile.isKycVerified).toBe(true);
    expect((profile as any).localKycBypass).toBeUndefined();
  });
});
