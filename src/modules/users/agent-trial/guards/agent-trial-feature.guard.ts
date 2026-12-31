import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AGENT_FEATURE_METADATA_KEY } from '../decorators/require-agent-feature.decorator';
import { AgentFeatureKey } from '../config/agent-trial-features.config';
import { AgentTrialService } from '../services/agent-trial.service';
import { UserType } from '../../enums/usertype';

@Injectable()
export class AgentTrialFeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly agentTrialService: AgentTrialService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<AgentFeatureKey | undefined>(
      AGENT_FEATURE_METADATA_KEY,
      [context.getHandler(), context.getClass()]
    );

    if (!feature) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user as
      | { id?: string; sub?: string; roles?: string[] }
      | undefined;

    const userId = user?.id ?? user?.sub;
    if (!user || !userId) {
      throw new UnauthorizedException();
    }

    const roles = (user.roles ?? []).map((r) => String(r).toUpperCase());
    if (roles.includes(UserType.ADMIN)) {
      return true;
    }

    if (!roles.includes(UserType.AGENT)) {
      return true;
    }

    const access = await this.agentTrialService.checkFeatureAccess(
      userId,
      feature
    );
    if (!access.allowed) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'TRIAL_EXPIRED_FEATURE_RESTRICTED',
        message: `Your 15-day free trial has expired. Feature "${feature}" is restricted.`,
        feature,
        trial_status: access.trialStatus,
        trial_expires_at: access.trialExpiresAt
      });
    }

    return true;
  }
}
