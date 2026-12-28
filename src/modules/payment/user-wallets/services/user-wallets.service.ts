import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserWallet } from '../../entities/user-wallets.entity';
import {
  CreateUserWalletDto,
  UpdateUserWalletDto
} from '../dto/user-wallets.dto';

@Injectable()
export class UserWalletsService {
  constructor(
    @InjectRepository(UserWallet)
    private readonly userWalletRepo: Repository<UserWallet>
  ) {}

  /**
   * Find wallet by user ID
   * Auto-creates wallet if not exists
   */
  async findOneByUserId(userId: string): Promise<UserWallet> {
    let wallet = await this.userWalletRepo.findOne({
      where: { user_id: userId }
    });
    if (!wallet) {
      try {
        wallet = await this.create({ user_id: userId });
      } catch (error: any) {
        // Created by a parallel request (user_id is unique)
        if (error?.code !== '23505') throw error;
        wallet = await this.userWalletRepo.findOneOrFail({
          where: { user_id: userId }
        });
      }
    }
    return wallet;
  }

  /**
   * Find wallet by wallet ID
   */
  async findOne(walletId: string): Promise<UserWallet> {
    const wallet = await this.userWalletRepo.findOne({
      where: { id: walletId }
    });
    if (!wallet) throw new NotFoundException('Wallet not found');
    return wallet;
  }

  /**
   * Get wallet balance for user
   */
  async getBalance(userId: string): Promise<number> {
    const wallet = await this.userWalletRepo.findOne({
      where: { user_id: userId },
      select: ['balance']
    });

    return wallet?.balance ?? 0;
  }

  /**
   * Create a new user wallet
   */
  async create(dto: CreateUserWalletDto): Promise<UserWallet> {
    const entity = this.userWalletRepo.create({
      user_id: dto.user_id,
      balance: dto.balance || 0,
      lifetime_credited: 0,
      lifetime_debited: 0,
      lifetime_expired: 0,
      is_active: dto.is_active !== undefined ? dto.is_active : true
    } as any);
    const saved = await this.userWalletRepo.save(entity);
    return Array.isArray(saved) ? saved[0] : saved;
  }

  /**
   * Update wallet
   */
  async update(userId: string, dto: UpdateUserWalletDto): Promise<UserWallet> {
    const wallet = await this.findOneByUserId(userId);
    await this.userWalletRepo.update(wallet.id, dto as any);
    return this.findOneByUserId(userId);
  }

  /**
   * Update wallet balance
   */
  async updateBalance(userId: string, newBalance: number): Promise<UserWallet> {
    return this.update(userId, { balance: newBalance } as any);
  }

  /**
   * Decrement wallet balance (for payment usage)
   */
  async decrementBalance(userId: string, amount: number): Promise<UserWallet> {
    const wallet = await this.tryDebit(userId, amount);
    if (!wallet) throw new BadRequestException('Insufficient wallet balance');
    return wallet;
  }

  /**
   * Takes `amount` only if the balance covers it, in one statement, so two
   * parallel requests cannot spend the same money. Null when it does not.
   */
  async tryDebit(userId: string, amount: number): Promise<UserWallet | null> {
    this.assertAmount(amount);
    const wallet = await this.findOneByUserId(userId);
    const result = await this.userWalletRepo
      .createQueryBuilder()
      .update()
      .set({
        balance: () => 'balance - :amount',
        lifetime_debited: () => 'COALESCE(lifetime_debited, 0) + :amount'
      })
      .where('id = :id AND is_active = true AND balance >= :amount', {
        id: wallet.id
      })
      .setParameter('amount', amount)
      .execute();
    return result.affected ? this.findOneByUserId(userId) : null;
  }

  private assertAmount(amount: number): void {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException('Invalid amount');
    }
  }

  /**
   * Increment wallet balance (for credits/refunds)
   */
  async incrementBalance(userId: string, amount: number): Promise<UserWallet> {
    this.assertAmount(amount);
    const wallet = await this.findOneByUserId(userId);
    await this.userWalletRepo
      .createQueryBuilder()
      .update()
      .set({
        balance: () => 'balance + :amount',
        lifetime_credited: () => 'COALESCE(lifetime_credited, 0) + :amount'
      })
      .where('id = :id', { id: wallet.id })
      .setParameter('amount', amount)
      .execute();
    return this.findOneByUserId(userId);
  }

  /**
   * Update lifetime stats
   */
  async updateLifetimeStats(
    userId: string,
    stats: {
      lifetime_credited?: number;
      lifetime_debited?: number;
      lifetime_expired?: number;
    }
  ): Promise<UserWallet> {
    return this.update(userId, stats as any);
  }

  /**
   * Increment lifetime expired (for expired cashback)
   */
  async incrementLifetimeExpired(
    userId: string,
    amount: number
  ): Promise<UserWallet> {
    const wallet = await this.findOneByUserId(userId);
    // Convert decimal string to number to avoid string concatenation
    const currentLifetimeExpired = Number(wallet.lifetime_expired) || 0;
    const newLifetimeExpired = currentLifetimeExpired + amount;
    return this.update(userId, { lifetime_expired: newLifetimeExpired } as any);
  }

  /**
   * Activate/deactivate wallet
   */
  async setActiveStatus(
    userId: string,
    isActive: boolean
  ): Promise<UserWallet> {
    return this.update(userId, { is_active: isActive } as any);
  }
}
