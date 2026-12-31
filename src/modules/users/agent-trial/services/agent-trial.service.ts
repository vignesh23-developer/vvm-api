import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../entities/user.entity';
import { UserType } from '../../enums/usertype';
import {
  AGENT_FEATURE_ACCESS_CONFIG,
  AGENT_TRIAL_DURATION_DAYS,
  AgentFeatureKey,
  AgentTrialStatus,
  getRestrictedAgentFeatureKeys,
  isAgentFeatureRestrictedAfterTrial
} from '../config/agent-trial-features.config';

export interface AgentTrialInfoResponse {
  trial_started_at: Date | null;
  trial_expires_at: Date | null;
  trial_status: AgentTrialStatus;
  remaining_trial_days: number;
  available_features: AgentFeatureKey[];
  restricted_features: AgentFeatureKey[];
}

@Injectable()
export class AgentTrialService {
  private static readonly MS_PER_DAY = 1000 * 60 * 60 * 24;

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>
  ) {}

  /**
   * Initializes a 15-day free trial once for an Agent who has never had a trial.
   * Never restarts or extends an existing trial.
   */
  async initializeTrialIfNeeded(
    userId: string,
    now: Date = new Date()
  ): Promise<{ initialized: boolean; trialStartedAt: Date | null; trialExpiresAt: Date | null }> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'roles', 'trialStartedAt', 'trialExpiresAt']
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.trialStartedAt || user.trialExpiresAt) {
      return {
        initialized: false,
        trialStartedAt: user.trialStartedAt ?? null,
        trialExpiresAt: user.trialExpiresAt ?? null
      };
    }

    const startedAt = new Date(now.getTime());
    const expiresAt = new Date(
      startedAt.getTime() + AGENT_TRIAL_DURATION_DAYS * AgentTrialService.MS_PER_DAY
    );

    await this.userRepo.update(userId, {
      trialStartedAt: startedAt,
      trialExpiresAt: expiresAt
    });

    return {
      initialized: true,
      trialStartedAt: startedAt,
      trialExpiresAt: expiresAt
    };
  }

  async getTrialInfo(
    userId: string,
    now: Date = new Date()
  ): Promise<AgentTrialInfoResponse> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: ['id', 'roles', 'trialStartedAt', 'trialExpiresAt']
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const startedAt = user.trialStartedAt ?? null;
    const expiresAt = user.trialExpiresAt ?? null;

    const isActive = Boolean(expiresAt && now.getTime() < expiresAt.getTime());
    const trialStatus = isActive
      ? AgentTrialStatus.ACTIVE
      : AgentTrialStatus.EXPIRED;

    const remainingTrialDays =
      isActive && expiresAt
        ? Math.max(
            0,
            Math.ceil(
              (expiresAt.getTime() - now.getTime()) / AgentTrialService.MS_PER_DAY
            )
          )
        : 0;

    const allFeatures = Object.keys(
      AGENT_FEATURE_ACCESS_CONFIG
    ) as AgentFeatureKey[];
    const configuredRestricted = new Set(getRestrictedAgentFeatureKeys());

    const restrictedFeatures = isActive
      ? []
      : allFeatures.filter((key) => configuredRestricted.has(key));
    const availableFeatures = isActive
      ? allFeatures
      : allFeatures.filter((key) => !configuredRestricted.has(key));

    return {
      trial_started_at: startedAt,
      trial_expires_at: expiresAt,
      trial_status: trialStatus,
      remaining_trial_days: remainingTrialDays,
      available_features: availableFeatures,
      restricted_features: restrictedFeatures
    };
  }

  async checkFeatureAccess(
    userId: string,
    feature: AgentFeatureKey,
    now: Date = new Date()
  ): Promise<{
    allowed: boolean;
    trialStatus: AgentTrialStatus;
    trialExpiresAt: Date | null;
  }> {
    if (!isAgentFeatureRestrictedAfterTrial(feature)) {
      return {
        allowed: true,
        trialStatus: AgentTrialStatus.ACTIVE,
        trialExpiresAt: null
      };
    }

    const info = await this.getTrialInfo(userId, now);
    return {
      allowed: info.trial_status === AgentTrialStatus.ACTIVE,
      trialStatus: info.trial_status,
      trialExpiresAt: info.trial_expires_at
    };
  }
}
