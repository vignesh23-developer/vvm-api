import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not } from 'typeorm';
import { AgentCompanyProfile } from '../../entities/agent-company-profile.entity';
import { S3StorageService } from '../../../shared/storage/s3-storage.service';
import { CreateAgentCompanyProfileDto } from '../dto/create-agent-company-profile.dto';
import { UpdateAgentCompanyProfileDto } from '../dto/update-agent-company-profile.dto';
import {
  assertOwnerOrAdmin,
  RequestUser
} from '../../../../common/security/access';
import {
  IMAGE_KINDS,
  IMAGE_MAX_BYTES,
  validateUpload
} from '../../../../common/security/file-validation';
import { UploadedFile } from '../../../property/property-media/types/uploaded-file';
import { UploadLogoMetaType } from '../type/upload-logo-meta.type';
import { AgentIndexingService } from '../../../search/services/agent-indexing.service';
import { AgentStatsService } from './agent-stats.service';
import { Property } from '../../../property/entities/properties.entity';

@Injectable()
export class AgentCompanyProfileService {
  constructor(
    @InjectRepository(AgentCompanyProfile)
    private readonly agentCompanyProfileRepository: Repository<AgentCompanyProfile>,
    @InjectRepository(Property)
    private readonly propertyRepo: Repository<Property>,
    private readonly agentStatsService: AgentStatsService,
    private readonly s3StorageService: S3StorageService,
    private readonly agentIndexingService: AgentIndexingService
  ) {}

  /** Throws unless the caller owns the company profile or is an admin. */
  async assertCanManage(id: string, user: RequestUser): Promise<void> {
    const profile = await this.agentCompanyProfileRepository.findOne({
      where: { id }
    });
    if (!profile) {
      throw new NotFoundException(`Agent company profile with ID ${id} not found`);
    }
    assertOwnerOrAdmin(
      user,
      profile.userId,
      'You can only manage your own company profile'
    );
  }

  async findAll(filters?: any) {
    return this.agentCompanyProfileRepository.find({
      where: filters,
      order: { updatedAt: 'DESC' },
    });
  }

  async findAllByUserId(userId: string, filters?: any) {
    filters['userId'] = userId;
    return this.agentCompanyProfileRepository.find({
      where: filters,
      order: { updatedAt: 'DESC' },
    });
  }

  async findOne(id: string) {
    const profile = await this.agentCompanyProfileRepository.findOne({
      where: { id },
    });

    if (!profile) {
      throw new NotFoundException(`Agent company profile with ID ${id} not found`);
    }

    return await this.toAgentProfileDto(profile);
  }

  async findByProfileName(profileName: string) {
    const profile = await this.agentCompanyProfileRepository.findOne({
      where: { profileName },
    });

    if (!profile) {
      throw new NotFoundException(`Profile with name ${profileName} not found`);
    }

    return await this.toAgentProfileDto(profile);
  }

  async checkProfileNameExists(profileName: string): Promise<boolean> {
    const count = await this.agentCompanyProfileRepository.count({
      where: { profileName },
    });
    return count > 0;
  }

  async checkProfileNameExistsForOthers(profileName: string, currentId: string): Promise<boolean> {
    const count = await this.agentCompanyProfileRepository.count({
      where: {
        profileName,
        id: Not(currentId)
      },
    });
    return count > 0;
  }

  async create(createAgentCompanyProfileDto: CreateAgentCompanyProfileDto) {
    // Calculate expiry date if expiryDays is provided
    let expiryDate: Date | undefined;
    if (createAgentCompanyProfileDto.expiryDays) {
      expiryDate = new Date();
      expiryDate.setDate(expiryDate.getDate() + createAgentCompanyProfileDto.expiryDays);
    }

    const profile = this.agentCompanyProfileRepository.create({
      ...createAgentCompanyProfileDto,
      expiryDate,
    });


    let saved  = await this.agentCompanyProfileRepository.save(profile) as AgentCompanyProfile;

    await this.propertyRepo.update(
      { owner_id: saved.userId },
      { agent_id: saved.id }
    );

    await this.agentIndexingService.indexAgent(saved.id);
    return saved;
  }

  async uploadLogo(
    profileId: string,
    file: UploadedFile,
    meta?: UploadLogoMetaType
  ) {
    // Verify profile exists
    const profile = await this.findOne(profileId);

    const { contentType, safeName } = validateUpload(
      file,
      IMAGE_KINDS,
      IMAGE_MAX_BYTES
    );

    const key = `agent-profiles/${profileId}/logo/${safeName}`;

    // Upload to S3
    const uploadResult = await this.s3StorageService.upload({
      key,
      body: file.buffer,
      contentType,
      acl: 'public-read',
      metadata: {
        profileId,
        title: meta?.title || '',
        description: meta?.description || '',
        media_category: meta?.media_category || 'logo',
      },
    });

    // Update profile with logo URL
    profile.companyLogo = uploadResult.url;

    // Save updated profile
    const savedProfile = await this.agentCompanyProfileRepository.save(profile);

    return {
      url: uploadResult.url,
      profile: savedProfile
    };
  }

  async update(id: string, updateAgentCompanyProfileDto: UpdateAgentCompanyProfileDto) {
    const profile = await this.findOne(id);

    if (updateAgentCompanyProfileDto.expiryDays) {
      const expiryDate = new Date();
      expiryDate.setDate(expiryDate.getDate() + updateAgentCompanyProfileDto.expiryDays);
      updateAgentCompanyProfileDto['expiryDate'] = expiryDate;
    }
    Object.assign(profile, updateAgentCompanyProfileDto);

    await this.agentCompanyProfileRepository.save(profile);
    await this.agentIndexingService.updateAgent(profile.id);
    return await this.toAgentProfileDto(profile);
  }

  async remove(id: string) {
    const profile = await this.findOne(id);

    if (profile.companyLogoKey) {
      try {
        await this.s3StorageService.delete({ key: profile.companyLogoKey });
      } catch (error) {
        console.error('Error deleting logo from S3:', error);
      }
    }
    await this.agentIndexingService.removeAgent(profile.id);
    return this.agentCompanyProfileRepository.remove(profile);
  }

  private async toAgentProfileDto(profile: AgentCompanyProfile) {
    return {
      ...profile,
      agentStats: await this.agentStatsService.getAgentStats(profile.id)
    };
  }

}