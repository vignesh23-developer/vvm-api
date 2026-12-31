import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { UserType } from '../enums/usertype';
import {
  AgentTrialInfoResponse,
  AgentTrialService
} from './services/agent-trial.service';

@ApiTags('Agent Trial')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.AGENT)
@Controller('agent/trial')
export class AgentTrialController {
  constructor(private readonly agentTrialService: AgentTrialService) {}

  @Get()
  @ApiOperation({
    summary: 'Get authenticated agent 15-day trial status and feature access'
  })
  @ApiResponse({ status: 200, description: 'Agent trial details retrieved' })
  @ApiResponse({ status: 403, description: 'Forbidden - Agent role required' })
  getMyTrialInfo(
    @CurrentUser() user: { id: string }
  ): Promise<AgentTrialInfoResponse> {
    return this.agentTrialService.getTrialInfo(user.id);
  }
}
