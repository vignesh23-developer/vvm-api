import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  OneToMany
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { LeadStatus } from './lead-status.entity';
import { EnquiryStatus } from '../enquiry/enums/enquiry-status.enum';

@Entity('enquiries')
@Index(['entity_type', 'entity_id'])
@Index(['status'])
@Index(['is_read'])
export class Enquiry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'uuid', nullable: true })
  user_id: string;

  @Column({ type: 'varchar', length: 50 })
  entity_type: string; // 'property', 'ad', etc.

  @Column({ type: 'uuid' })
  entity_id: string; // ID of the property, ad, etc.

  @Column()
  name: string;

  @Column()
  email: string;

  @Column({ nullable: true })
  phone: string;

  @Column('text')
  message: string;

  @Column({ default: EnquiryStatus.NEW_LEAD })
  status: string; // NEW_LEAD, ATTEMPT_CALL, FOLLOW_UP, NOT_INTERESTED, OTHER

  @Column({ type: 'boolean', default: false })
  is_read: boolean;

  @Column({ type: 'timestamp', nullable: true })
  read_at: Date | null;

  @Column('jsonb', { nullable: true })
  metadata: Record<string, any>; // Additional context like preferred viewing time, budget, etc.

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @OneToMany(() => LeadStatus, (leadStatus) => leadStatus.enquiry)
  lead_statuses: LeadStatus[];

}
