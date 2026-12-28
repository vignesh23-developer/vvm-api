import { BadRequestException, Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { WalletTransactionsService } from './services/wallet-transactions.service';
import { UserWalletsService } from '../user-wallets/services/user-wallets.service';
import {
  CreateWalletTransactionDto,
  CreateWalletCreditDto,
  CreateWalletDebitDto,
} from './dto/wallet-transactions.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { assertOwnerOrAdmin } from '../../../common/security/access';

@ApiTags('wallet-transactions')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('wallet-transactions')
export class WalletTransactionsController {
  constructor(
    private readonly service: WalletTransactionsService,
    private readonly walletService: UserWalletsService,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'Get wallet transaction by ID' })
  @ApiParam({ name: 'id', example: 'wtxn-001' })
  async getTransaction(@Param('id') id: string, @CurrentUser() user: any) {
    const transaction = await this.service.findOne(id);
    await this.assertWalletAccess(transaction.user_wallet_id, user);
    return { success: true, data: transaction };
  }

  @Get('wallet/:walletId')
  @ApiOperation({ summary: "Get all transactions for a wallet" })
  @ApiParam({ name: 'walletId', example: 'wallet-001' })
  @ApiQuery({ name: 'type', required: false, example: 'CREDIT', enum: ['CREDIT', 'DEBIT'] })
  @ApiQuery({ name: 'status', required: false, example: 'COMPLETED' })
  async getByWallet(
    @Param('walletId') walletId: string,
    @CurrentUser() user: any,
    @Query('type') type?: string,
    @Query('status') status?: string,
  ) {
    await this.assertWalletAccess(walletId, user);
    const transactions = await this.service.findByWalletId(walletId, { type, status });
    return { success: true, data: transactions };
  }

  @Roles('ADMIN')
  @Get('reference/:referenceType/:referenceId')
  @ApiOperation({ summary: 'Get transactions by reference' })
  @ApiParam({ name: 'referenceType', example: 'payment_order' })
  @ApiParam({ name: 'referenceId', example: 'ord-001' })
  async getByReference(
    @Param('referenceType') referenceType: string,
    @Param('referenceId') referenceId: string,
  ) {
    const transactions = await this.service.findByReference(referenceType, referenceId);
    return { success: true, data: transactions };
  }

  @Roles('ADMIN')
  @Get('source/:source')
  @ApiOperation({ summary: 'Get transactions by source' })
  @ApiParam({ name: 'source', example: 'REFERRAL_BONUS' })
  async getBySource(@Param('source') source: string) {
    const transactions = await this.service.findBySource(source);
    return { success: true, data: transactions };
  }

  @Roles('ADMIN')
  @Post()
  @ApiOperation({ summary: 'Create wallet transaction' })
  @ApiBody({
    type: CreateWalletTransactionDto,
    examples: {
      sample: {
        summary: 'Create a wallet transaction',
        value: {
          user_wallet_id: 'wallet-001',
          type: 'CREDIT',
          source: 'REFERRAL_BONUS',
          amount: 100.0,
          balance_after: 100.0,
          reference_type: 'user_referral',
          reference_id: 'ref-user-999',
          description: 'Referral bonus',
          expires_at: '2025-04-01T00:00:00Z',
        },
      },
    },
  })
  async create(@Body() dto: CreateWalletTransactionDto) {
    const transaction = await this.service.create(dto);
    return { success: true, data: transaction };
  }

  @Roles('ADMIN')
  @Post('credit')
  @ApiOperation({ summary: 'Create wallet credit transaction' })
  @ApiBody({
    type: CreateWalletCreditDto,
    examples: {
      sample: {
        summary: 'Credit wallet',
        value: {
          user_wallet_id: 'wallet-001',
          source: 'REFERRAL_BONUS',
          amount: 100.0,
          reference_type: 'user_referral',
          reference_id: 'ref-user-999',
          description: 'Referral bonus',
          expires_at: '2025-04-01T00:00:00Z',
        },
      },
    },
  })
  async createCredit(@Body() dto: CreateWalletCreditDto) {
    this.assertPositive(dto.amount);
    const wallet = await this.walletService.findOne(dto.user_wallet_id);
    const updated = await this.walletService.incrementBalance(
      wallet.user_id,
      dto.amount,
    );
    const transaction = await this.service.createCredit({
      ...dto,
      balance_after: Number(updated.balance),
    });

    return { success: true, data: transaction };
  }

  @Roles('ADMIN')
  @Post('debit')
  @ApiOperation({ summary: 'Create wallet debit transaction' })
  @ApiBody({
    type: CreateWalletDebitDto,
    examples: {
      sample: {
        summary: 'Debit wallet',
        value: {
          user_wallet_id: 'wallet-001',
          source: 'PAYMENT_USAGE',
          amount: 100.0,
          reference_type: 'payment_order',
          reference_id: 'ord-001',
          description: 'Used for Premium subscription payment',
          status: 'HOLD',
        },
      },
    },
  })
  async createDebit(@Body() dto: CreateWalletDebitDto) {
    this.assertPositive(dto.amount);
    const wallet = await this.walletService.findOne(dto.user_wallet_id);

    // The balance only changes when the debit is final, not for a HOLD
    const isFinal = dto.status === 'COMPLETED' || !dto.status;
    const balanceAfter = isFinal
      ? Number(
          (await this.walletService.decrementBalance(wallet.user_id, dto.amount))
            .balance,
        )
      : Number(wallet.balance) - dto.amount;

    const transaction = await this.service.createDebit({
      ...dto,
      balance_after: balanceAfter,
    });

    return { success: true, data: transaction };
  }

  private assertPositive(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be greater than zero');
    }
  }

  private async assertWalletAccess(walletId: string, user: any): Promise<void> {
    const wallet = await this.walletService.findOne(walletId);
    assertOwnerOrAdmin(user, wallet.user_id);
  }
}
