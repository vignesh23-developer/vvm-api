import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Property } from '../../entities/properties.entity';
import { PropertyApproval } from '../../entities/property-approval.entity';
import { PropertyIndexingService } from '../../../search';
import { NotificationService } from '../../../notification/services/notification.service';
import { NotificationEntityType } from '../../../notification/enums/notification.enum';
import { User } from '../../../users/entities/user.entity';
import { UserWalletsService } from '../../../payment/user-wallets/services/user-wallets.service';
import { WalletTransactionsService } from '../../../payment/wallet-transactions/services/wallet-transactions.service';
import {
  assertOwnerOrAdmin,
  RequestUser
} from '../../../../common/security/access';

@Injectable()
export class PropertyApprovalService {
  private readonly logger = new Logger(PropertyApprovalService.name);
  private readonly propertyRewardCashback: number = 200;

  constructor(
    @InjectRepository(Property)
    private readonly propertyRepo: Repository<Property>,
    @InjectRepository(PropertyApproval)
    private readonly approvalRepo: Repository<PropertyApproval>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly propertyIndexingService: PropertyIndexingService,
    private readonly notificationService: NotificationService,
    private readonly userWalletService: UserWalletsService,
    private readonly walletTransactionsService: WalletTransactionsService
  ) {}

  async list(page = 1, limit = 10, status?: string) {
    const [data, total] = await this.approvalRepo.findAndCount({
      where: status ? { status } : {},
      order: { created_at: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
      relations: { property: true }
    });
    return { data, total, page, limit };
  }

  async get(id: string) {
    const row = await this.approvalRepo.findOne({
      where: { id },
      relations: { property: true }
    });
    if (!row) throw new NotFoundException('Approval not found');
    return row;
  }

  async getByPropertyId(propertyId: string, user: RequestUser) {
    const property = await this.propertyRepo.findOne({
      where: { id: propertyId }
    });
    if (!property) throw new NotFoundException('Property not found');
    assertOwnerOrAdmin(user, property.owner_id);

    const approvals = await this.approvalRepo.findOne({
      where: { property_id: propertyId },
      relations: { property: true },
      order: { created_at: 'DESC' }
    });

    return approvals;
  }

  async startReview(propertyId: string, reviewerId: string, comments?: string) {
    const property = await this.propertyRepo.findOne({
      where: { id: propertyId }
    });
    if (!property) throw new NotFoundException('Property not found');

    // Check if approval already exists
    const existing = await this.approvalRepo.findOne({
      where: { property_id: propertyId },
      order: { created_at: 'DESC' }
    });

    if (existing && existing.status === 'UNDER_REVIEW') {
      throw new BadRequestException('Property is already under review');
    }

    // Create new approval record
    const approval = this.approvalRepo.create({
      property_id: propertyId,
      status: 'UNDER_REVIEW',
      reviewer_id: reviewerId,
      comments
    });

    await this.approvalRepo.save(approval);
    await this.propertyRepo.update(propertyId, {
      approval_status: 'UNDER_REVIEW'
    });

    return this.approvalRepo.findOne({
      where: { id: approval.id },
      relations: { property: true }
    });
  }

  async approveProperty(
    propertyId: string,
    reviewerId: string,
    comments?: string
  ) {
    const property = await this.propertyRepo.findOne({
      where: { id: propertyId }
    });
    if (!property) throw new NotFoundException('Property not found');

    // Get or create approval record
    let approval = await this.approvalRepo.findOne({
      where: { property_id: propertyId },
      order: { created_at: 'DESC' }
    });

    if (!approval) {
      // Create approval record if it doesn't exist
      approval = this.approvalRepo.create({
        property_id: propertyId,
        status: 'APPROVED',
        reviewer_id: reviewerId,
        comments,
        resolved_at: new Date()
      });
      await this.approvalRepo.save(approval);
    } else {
      // Update existing approval
      await this.approvalRepo.update(approval.id, {
        status: 'APPROVED',
        comments,
        reviewer_id: reviewerId,
        resolved_at: new Date()
      });
    }

    await this.propertyRepo.update(propertyId, {
      approval_status: 'APPROVED',
      approved_at: new Date(),
      is_published: true,
      published_at: new Date(),
      is_verified: true
    });

    await this.propertyIndexingService.updateProperty(propertyId);

    // Send property approved notification to owner
    if (property.owner_id) {
      const user = await this.userRepo.findOne({
        where: { id: property.owner_id }
      });
      if (!user) throw new NotFoundException('User not found');
      
      // Check the number of approved properties for this user (including this one)
      const approvedPropertiesCount = await this.propertyRepo.count({
        where: {
          owner_id: property.owner_id,
          approval_status: 'APPROVED'
        }
      });

      // If this is the 3rd approved property, add cashback
      if (approvedPropertiesCount === 3) {
        await this.addPropertyCashbackAmount(property);
      }

      try {
        const propertyUrl = `/properties/${propertyId}`;
        await this.notificationService.send({
          userId: property.owner_id,
          templateCode: 'PROPERTY_APPROVED',
          variables: {
            property_title: property.title,
            property_id: propertyId,
            property_url: propertyUrl,
            short_url: propertyUrl,
            user_name:
              `${user.firstName}${user.lastName ? ` ${user.lastName}` : ''}`.trim() ||
              user.firstName ||
              'User',
            user_email: user.email,
            phoneNumber: user.phoneNumber
          },
          entityType: NotificationEntityType.PROPERTY,
          entityId: propertyId
        });
      } catch (error) {
        // Log error but don't break the flow
        console.error('Failed to send property approved notification', error);
      }
    }

    return this.approvalRepo.findOne({
      where: { id: approval.id },
      relations: { property: true }
    });
  }

  async rejectProperty(
    propertyId: string,
    reviewerId: string,
    rejection_reason: string,
    comments?: string
  ) {
    const property = await this.propertyRepo.findOne({
      where: { id: propertyId }
    });
    if (!property) throw new NotFoundException('Property not found');

    // Get or create approval record
    let approval = await this.approvalRepo.findOne({
      where: { property_id: propertyId },
      order: { created_at: 'DESC' }
    });

    if (!approval) {
      // Create approval record if it doesn't exist
      approval = this.approvalRepo.create({
        property_id: propertyId,
        status: 'REJECTED',
        reviewer_id: reviewerId,
        rejection_reason,
        comments,
        resolved_at: new Date()
      });
      await this.approvalRepo.save(approval);
    } else {
      // Update existing approval
      await this.approvalRepo.update(approval.id, {
        status: 'REJECTED',
        reviewer_id: reviewerId,
        rejection_reason,
        comments,
        resolved_at: new Date()
      });
    }

    await this.propertyRepo.update(propertyId, {
      approval_status: 'REJECTED',
      approved_at: new Date(),
      is_published: false
    });

    await this.propertyIndexingService.updateProperty(propertyId);

    return this.approvalRepo.findOne({
      where: { id: approval.id },
      relations: { property: true }
    });
  }

  async requestChangesForProperty(
    propertyId: string,
    reviewerId: string,
    required_changes: string,
    comments?: string
  ) {
    const property = await this.propertyRepo.findOne({
      where: { id: propertyId }
    });
    if (!property) throw new NotFoundException('Property not found');

    // Get or create approval record
    let approval = await this.approvalRepo.findOne({
      where: { property_id: propertyId },
      order: { created_at: 'DESC' }
    });

    if (!approval) {
      // Create approval record if it doesn't exist
      approval = this.approvalRepo.create({
        property_id: propertyId,
        status: 'UNDER_REVIEW',
        reviewer_id: reviewerId,
        requires_changes: true,
        required_changes,
        comments
      });
      await this.approvalRepo.save(approval);
    } else {
      // Update existing approval
      await this.approvalRepo.update(approval.id, {
        status: 'UNDER_REVIEW',
        reviewer_id: reviewerId,
        requires_changes: true,
        required_changes,
        comments
      });
    }

    await this.propertyRepo.update(propertyId, {
      approval_status: 'UNDER_REVIEW',
      is_published: false,
      is_verified: false
    });

    await this.propertyIndexingService.indexProperty(propertyId);

    // Send property needs update notification to owner
    if (property.owner_id) {
      try {
        const user = await this.userRepo.findOne({
          where: { id: property.owner_id }
        });
        if (!user) throw new NotFoundException('User not found');
        await this.notificationService.send({
          userId: property.owner_id,
          templateCode: 'PROPERTY_REJECTED',
          variables: {
            property_title: property.title,
            property_id: propertyId,
            rejection_reason: required_changes,
            user_name:
              `${user.firstName}${user.lastName ? ` ${user.lastName}` : ''}`.trim() ||
              user.firstName ||
              'User',
            user_email: user.email,
            phoneNumber: user.phoneNumber
          },
          entityType: NotificationEntityType.PROPERTY,
          entityId: propertyId
        });
      } catch (error) {
        // Log error but don't break the flow
        console.error(
          'Failed to send property needs update notification',
          error
        );
      }
    }

    return this.approvalRepo.findOne({
      where: { id: approval.id },
      relations: { property: true }
    });
  }

  async stats() {
    const statuses = ['PENDING', 'APPROVED', 'REJECTED', 'UNDER_REVIEW'];
    const items = await Promise.all(
      statuses.map(async (s) => ({
        status: s,
        count: await this.approvalRepo.count({ where: { status: s } })
      }))
    );
    return { items, total: items.reduce((a, b) => a + b.count, 0) };
  }

  private async addPropertyCashbackAmount(property: Property) {
    try {
      let wallet = await this.userWalletService.findOneByUserId(property.owner_id);

      // Create wallet if it doesn't exist
      if (!wallet) {
        await this.userWalletService.create({ user_id: property.owner_id });
        this.logger.log(`User wallet created for user ${property.owner_id}`);
        
        wallet = await this.userWalletService.findOneByUserId(property.owner_id);
      }

      // Update wallet balance and get updated wallet (incrementBalance handles the addition)
      const updatedWallet = await this.userWalletService.incrementBalance(
        property.owner_id,
        this.propertyRewardCashback
      );

      // Get the actual balance after increment (incrementBalance already did the calculation)
      const balanceAfter = Number(updatedWallet.balance) || 0;

      await this.walletTransactionsService.createCredit({
        user_wallet_id: wallet.id,
        amount: this.propertyRewardCashback,
        balance_after: balanceAfter,
        source: 'PROPERTY_APPROVAL',
        reference_type: 'PROPERTY',
        reference_id: property.id,
        description: 'Property approval cashback - 3rd property approved'
      });

      this.logger.log(
        `Property cashback ₹${this.propertyRewardCashback} credited to user ${property.owner_id}. New balance: ₹${balanceAfter}`
      );
    } catch (error) {
      this.logger.error(
        `Failed to credit property cashback for user ${property.owner_id}`,
        error
      );
    }
  }
}
