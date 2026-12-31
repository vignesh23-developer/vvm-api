import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { User } from '../../entities/user.entity';
import {
  AccountDeletionRequest,
  DeletionRequestStatus
} from '../../entities/account-deletion-request.entity';
import { AgentCompanyProfile } from '../../entities/agent-company-profile.entity';
import { UserType } from '../../enums/usertype';
import {
  CreateDeletionRequestDto,
  ListAgentsQueryDto,
  ListDeletionRequestsQueryDto,
  ReviewDeletionRequestDto
} from '../dto/agent-account.dto';
import { AgentIndexingService } from '../../../search/services/agent-indexing.service';
import { DeviceSessionService } from '../../../shared/services/auth/device-session.service';
import { AgentTrialService } from '../../agent-trial/services/agent-trial.service';

@Injectable()
export class AgentAccountService {
  private readonly logger = new Logger(AgentAccountService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(AccountDeletionRequest)
    private readonly deletionRequestRepo: Repository<AccountDeletionRequest>,
    @InjectRepository(AgentCompanyProfile)
    private readonly companyProfileRepo: Repository<AgentCompanyProfile>,
    @Optional()
    private readonly agentIndexingService?: AgentIndexingService,
    @Optional()
    private readonly deviceSessionService?: DeviceSessionService,
    @Optional()
    private readonly agentTrialService?: AgentTrialService
  ) {}

  async submitDeletionRequest(userId: string, dto: CreateDeletionRequestDto) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user || !user.isActive || user.deletedAt) {
      throw new NotFoundException('Active agent account not found');
    }

    if (!user.roles?.includes(UserType.AGENT)) {
      throw new ForbiddenException('Only Agent accounts can submit deletion requests');
    }

    const existingPending = await this.deletionRequestRepo.findOne({
      where: { userId, status: DeletionRequestStatus.PENDING }
    });

    if (existingPending) {
      throw new ConflictException(
        'A pending account deletion request already exists'
      );
    }

    const request = this.deletionRequestRepo.create({
      userId,
      reason: dto.reason?.trim() || undefined,
      status: DeletionRequestStatus.PENDING
    });

    return this.deletionRequestRepo.save(request);
  }

  async getMyDeletionRequests(userId: string) {
    return this.deletionRequestRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' }
    });
  }

  async listAgents(query: ListAgentsQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(Number(query.limit) || 10, 50));

    const qb = this.userRepo
      .createQueryBuilder('user')
      .where(':agentRole = ANY(user.roles)', { agentRole: UserType.AGENT })
      .andWhere('user.deletedAt IS NULL');

    if (query.isActive !== undefined) {
      qb.andWhere('user.isActive = :isActive', {
        isActive: query.isActive === 'true'
      });
    }

    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      qb.andWhere(
        new Brackets((sub) => {
          sub
            .where('user.firstName ILIKE :pattern', { pattern })
            .orWhere('user.lastName ILIKE :pattern', { pattern })
            .orWhere('user.email ILIKE :pattern', { pattern })
            .orWhere('user.phoneNumber ILIKE :pattern', { pattern });
        })
      );
    }

    qb.orderBy('user.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [users, total] = await qb.getManyAndCount();

    const userIds = users.map((u) => u.id);
    const profiles = userIds.length
      ? await this.companyProfileRepo
          .createQueryBuilder('profile')
          .where('profile.userId IN (:...userIds)', { userIds })
          .getMany()
      : [];

    const profilesByUserId = new Map<string, AgentCompanyProfile[]>();
    for (const p of profiles) {
      const list = profilesByUserId.get(p.userId) ?? [];
      list.push(p);
      profilesByUserId.set(p.userId, list);
    }

    return {
      data: users.map((u) => this.toSafeAgentDto(u, profilesByUserId.get(u.id) ?? [])),
      total,
      page,
      limit
    };
  }

  async deactivateAgent(agentId: string) {
    const user = await this.findAgentUserOrThrow(agentId);

    if (user.deletedAt) {
      throw new BadRequestException('Cannot deactivate a deleted account');
    }

    user.isActive = false;
    await this.userRepo.save(user);

    const profiles = await this.companyProfileRepo.find({
      where: { userId: agentId }
    });
    for (const profile of profiles) {
      profile.isActive = false;
      profile.isDeactivated = true;
      await this.companyProfileRepo.save(profile);
      await this.safeRemoveFromIndex(profile.id);
    }

    if (this.deviceSessionService) {
      await this.deviceSessionService.deactivateAllUserSessions(agentId);
    }

    return this.toSafeAgentDto(user, profiles);
  }

  async activateAgent(agentId: string) {
    const user = await this.findAgentUserOrThrow(agentId);

    if (user.deletedAt) {
      throw new BadRequestException('Cannot reactivate a deleted account');
    }

    user.isActive = true;
    await this.userRepo.save(user);
    await this.agentTrialService?.initializeTrialIfNeeded(agentId);

    const profiles = await this.companyProfileRepo.find({
      where: { userId: agentId }
    });
    for (const profile of profiles) {
      profile.isActive = true;
      profile.isDeactivated = false;
      await this.companyProfileRepo.save(profile);
      await this.safeIndexAgent(profile.id);
    }

    return this.toSafeAgentDto(user, profiles);
  }

  async listDeletionRequests(query: ListDeletionRequestsQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(Number(query.limit) || 10, 50));

    const qb = this.deletionRequestRepo
      .createQueryBuilder('req')
      .leftJoinAndSelect('req.user', 'user')
      .orderBy('req.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (query.status) {
      qb.where('req.status = :status', { status: query.status });
    }

    const [requests, total] = await qb.getManyAndCount();

    return {
      data: requests.map((r) => this.toDeletionRequestResponse(r)),
      total,
      page,
      limit
    };
  }

  async approveDeletionRequest(
    requestId: string,
    adminId: string,
    dto: ReviewDeletionRequestDto
  ) {
    const request = await this.deletionRequestRepo.findOne({
      where: { id: requestId },
      relations: ['user']
    });

    if (!request) {
      throw new NotFoundException('Deletion request not found');
    }

    if (request.status !== DeletionRequestStatus.PENDING) {
      throw new BadRequestException('Deletion request has already been processed');
    }

    const now = new Date();
    request.status = DeletionRequestStatus.APPROVED;
    request.reviewedBy = adminId;
    request.reviewedAt = now;
    request.reviewNotes = dto.reviewNotes?.trim() || undefined;
    await this.deletionRequestRepo.save(request);

    // Soft-delete user to preserve related properties, ads, enquiries, and historical records
    await this.userRepo.update(request.userId, {
      isActive: false,
      deletedAt: now
    });

    const profiles = await this.companyProfileRepo.find({
      where: { userId: request.userId }
    });
    for (const profile of profiles) {
      profile.isActive = false;
      profile.isDeactivated = true;
      await this.companyProfileRepo.save(profile);
      await this.safeRemoveFromIndex(profile.id);
    }

    if (this.deviceSessionService) {
      await this.deviceSessionService.deactivateAllUserSessions(request.userId);
    }

    if (request.user) {
      request.user.isActive = false;
      request.user.deletedAt = now;
    }

    return this.toDeletionRequestResponse(request);
  }

  async rejectDeletionRequest(
    requestId: string,
    adminId: string,
    dto: ReviewDeletionRequestDto
  ) {
    const request = await this.deletionRequestRepo.findOne({
      where: { id: requestId },
      relations: ['user']
    });

    if (!request) {
      throw new NotFoundException('Deletion request not found');
    }

    if (request.status !== DeletionRequestStatus.PENDING) {
      throw new BadRequestException('Deletion request has already been processed');
    }

    request.status = DeletionRequestStatus.REJECTED;
    request.reviewedBy = adminId;
    request.reviewedAt = new Date();
    request.reviewNotes = dto.reviewNotes?.trim() || undefined;
    await this.deletionRequestRepo.save(request);

    return this.toDeletionRequestResponse(request);
  }

  private async findAgentUserOrThrow(agentId: string): Promise<User> {
    const user = await this.userRepo.findOne({ where: { id: agentId } });
    if (!user || !user.roles?.includes(UserType.AGENT)) {
      throw new NotFoundException('Agent account not found');
    }
    return user;
  }

  private async safeIndexAgent(profileId: string): Promise<void> {
    if (!this.agentIndexingService) return;
    try {
      await this.agentIndexingService.indexAgent(profileId);
    } catch (error) {
      this.logger.warn(
        `Failed to index agent profile ${profileId}: ${(error as Error).message}`
      );
    }
  }

  private async safeRemoveFromIndex(profileId: string): Promise<void> {
    if (!this.agentIndexingService) return;
    try {
      await this.agentIndexingService.removeAgent(profileId);
    } catch (error) {
      this.logger.warn(
        `Failed to remove agent profile ${profileId} from index: ${(error as Error).message}`
      );
    }
  }

  private toSafeAgentDto(user: User, profiles: AgentCompanyProfile[]) {
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName ?? null,
      email: user.email ?? null,
      phoneNumber: user.phoneNumber ?? null,
      isActive: user.isActive,
      isKycVerified: user.isKycVerified,
      roles: user.roles,
      deletedAt: user.deletedAt ?? null,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      companyProfiles: profiles.map((p) => ({
        id: p.id,
        companyName: p.companyName,
        profileName: p.profileName,
        isActive: p.isActive,
        isDeactivated: p.isDeactivated,
        isVerified: p.isVerified
      }))
    };
  }

  private toDeletionRequestResponse(request: AccountDeletionRequest) {
    return {
      id: request.id,
      userId: request.userId,
      reason: request.reason ?? null,
      status: request.status,
      reviewedBy: request.reviewedBy ?? null,
      reviewedAt: request.reviewedAt ?? null,
      reviewNotes: request.reviewNotes ?? null,
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
      ...(request.user
        ? {
            user: {
              id: request.user.id,
              firstName: request.user.firstName,
              lastName: request.user.lastName ?? null,
              email: request.user.email ?? null,
              phoneNumber: request.user.phoneNumber ?? null,
              isActive: request.user.isActive,
              roles: request.user.roles,
              deletedAt: request.user.deletedAt ?? null
            }
          }
        : {})
    };
  }
}
