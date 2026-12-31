import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { UserType } from '../enums/usertype';
import { AgentAccountService } from './services/agent-account.service';
import {
  CreateDeletionRequestDto,
  ListAgentsQueryDto,
  ListDeletionRequestsQueryDto,
  ReviewDeletionRequestDto
} from './dto/agent-account.dto';

@ApiTags('Agent Account')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.AGENT)
@Controller('agent/account')
export class AgentAccountController {
  constructor(private readonly agentAccountService: AgentAccountService) {}

  @Post('deletion-request')
  @ApiOperation({ summary: 'Submit an agent account deletion request' })
  @ApiResponse({ status: 201, description: 'Deletion request submitted' })
  @ApiResponse({ status: 403, description: 'Forbidden - Agent role required' })
  @ApiResponse({
    status: 409,
    description: 'Pending deletion request already exists'
  })
  submitDeletionRequest(
    @CurrentUser() user: { id: string },
    @Body() dto: CreateDeletionRequestDto
  ) {
    return this.agentAccountService.submitDeletionRequest(user.id, dto);
  }

  @Get('deletion-request')
  @ApiOperation({ summary: 'Get current agent account deletion requests' })
  @ApiResponse({ status: 200, description: 'Deletion requests retrieved' })
  getMyDeletionRequests(@CurrentUser() user: { id: string }) {
    return this.agentAccountService.getMyDeletionRequests(user.id);
  }
}

@ApiTags('Admin - Agent Account Management')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserType.ADMIN)
@Controller('admin/agents')
export class AdminAgentAccountController {
  constructor(private readonly agentAccountService: AgentAccountService) {}

  @Get()
  @ApiOperation({ summary: 'List agent accounts' })
  @ApiResponse({ status: 200, description: 'Agents retrieved' })
  listAgents(@Query() query: ListAgentsQueryDto) {
    return this.agentAccountService.listAgents(query);
  }

  @Get('deletion-requests')
  @ApiOperation({ summary: 'List all agent account deletion requests' })
  @ApiResponse({ status: 200, description: 'Deletion requests retrieved' })
  listDeletionRequests(@Query() query: ListDeletionRequestsQueryDto) {
    return this.agentAccountService.listDeletionRequests(query);
  }

  @Patch('deletion-requests/:requestId/approve')
  @ApiOperation({ summary: 'Approve an agent account deletion request' })
  @ApiParam({ name: 'requestId', description: 'Deletion request UUID' })
  @ApiResponse({ status: 200, description: 'Deletion request approved' })
  approveDeletionRequest(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @CurrentUser() admin: { id: string },
    @Body() dto: ReviewDeletionRequestDto
  ) {
    return this.agentAccountService.approveDeletionRequest(
      requestId,
      admin.id,
      dto
    );
  }

  @Patch('deletion-requests/:requestId/reject')
  @ApiOperation({ summary: 'Reject an agent account deletion request' })
  @ApiParam({ name: 'requestId', description: 'Deletion request UUID' })
  @ApiResponse({ status: 200, description: 'Deletion request rejected' })
  rejectDeletionRequest(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @CurrentUser() admin: { id: string },
    @Body() dto: ReviewDeletionRequestDto
  ) {
    return this.agentAccountService.rejectDeletionRequest(
      requestId,
      admin.id,
      dto
    );
  }

  @Patch(':id/deactivate')
  @ApiOperation({ summary: 'Deactivate an agent account' })
  @ApiParam({ name: 'id', description: 'Agent User UUID' })
  @ApiResponse({ status: 200, description: 'Agent account deactivated' })
  deactivateAgent(@Param('id', ParseUUIDPipe) id: string) {
    return this.agentAccountService.deactivateAgent(id);
  }

  @Patch(':id/activate')
  @ApiOperation({ summary: 'Reactivate a deactivated agent account' })
  @ApiParam({ name: 'id', description: 'Agent User UUID' })
  @ApiResponse({ status: 200, description: 'Agent account activated' })
  activateAgent(@Param('id', ParseUUIDPipe) id: string) {
    return this.agentAccountService.activateAgent(id);
  }
}
