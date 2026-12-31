/**
 * Local-only, idempotent Super Admin seeder.
 * Refuses to run outside development or against non-local database hosts.
 *
 * Usage:
 *   NODE_ENV=development SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... \
 *     corepack pnpm exec ts-node -r tsconfig-paths/register src/scripts/seed-local-admin.ts
 */

import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { AppDataSource } from '../config/typeorm.config';
import { User } from '../modules/users/entities/user.entity';
import { Role } from '../modules/users/entities/role.entity';
import { UserType } from '../modules/users/enums/usertype';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,50}$/;

export function assertLocalDevelopment(env: NodeJS.ProcessEnv = process.env): void {
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv !== 'development') {
    throw new Error(
      `Refusing to seed admin: NODE_ENV must be "development" (got "${nodeEnv || 'unset'}").`
    );
  }

  const dbHost = (env.DB_HOST || '').trim().toLowerCase();
  if (!LOCAL_HOSTS.has(dbHost)) {
    throw new Error(
      `Refusing to seed admin: DB_HOST must be a local host (got "${dbHost || 'unset'}").`
    );
  }

  const dbName = (env.DB_NAME || '').trim();
  if (dbName !== 'vvm_dev') {
    throw new Error(
      `Refusing to seed admin: DB_NAME must be "vvm_dev" (got "${dbName || 'unset'}").`
    );
  }
}

async function seedLocalAdmin(): Promise<void> {
  assertLocalDevelopment();

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const firstName = process.env.SEED_ADMIN_FIRST_NAME?.trim() || 'Super';
  const lastName = process.env.SEED_ADMIN_LAST_NAME?.trim() || 'Admin';
  const phoneNumber = process.env.SEED_ADMIN_PHONE?.trim() || undefined;

  if (!email) {
    throw new Error('SEED_ADMIN_EMAIL is required.');
  }
  if (!password || !PASSWORD_REGEX.test(password)) {
    throw new Error(
      'SEED_ADMIN_PASSWORD is required and must be 8-50 chars with uppercase, lowercase, digit, and special character (@$!%*?&).'
    );
  }

  await AppDataSource.initialize();

  try {
    const roleRepo = AppDataSource.getRepository(Role);
    const userRepo = AppDataSource.getRepository(User);

    const baseRoles: Array<{ name: UserType; description: string }> = [
      { name: UserType.ADMIN, description: 'System administrator with full access' },
      { name: UserType.AGENT, description: 'Property/Ad agent' },
      { name: UserType.BUYER, description: 'Standard buyer user' }
    ];

    for (const roleDef of baseRoles) {
      const existingRole = await roleRepo.findOne({ where: { name: roleDef.name } });
      if (!existingRole) {
        await roleRepo.save(roleRepo.create(roleDef));
      }
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    let adminUser = await userRepo.findOne({ where: { email } });

    if (!adminUser) {
      adminUser = userRepo.create({
        email,
        password: hashedPassword,
        firstName,
        lastName,
        phoneNumber,
        roles: [UserType.ADMIN],
        isActive: true,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        ...(phoneNumber
          ? { isPhoneVerified: true, phoneVerifiedAt: new Date() }
          : {})
      });
      await userRepo.save(adminUser);
      console.log(`Created local Super Admin (${adminUser.id}) for ${email}`);
    } else {
      const roles = Array.isArray(adminUser.roles) ? [...adminUser.roles] : [];
      if (!roles.includes(UserType.ADMIN)) {
        roles.push(UserType.ADMIN);
      }
      adminUser.roles = roles;
      adminUser.password = hashedPassword;
      adminUser.isActive = true;
      adminUser.isEmailVerified = true;
      adminUser.emailVerifiedAt = adminUser.emailVerifiedAt ?? new Date();
      await userRepo.save(adminUser);
      console.log(`Updated existing local Super Admin (${adminUser.id}) for ${email}`);
    }
  } finally {
    await AppDataSource.destroy();
  }
}

if (require.main === module) {
  seedLocalAdmin().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
