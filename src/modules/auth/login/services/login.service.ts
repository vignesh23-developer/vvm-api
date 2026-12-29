import {
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  Optional,
  UnauthorizedException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isLocalKycBypassEnabled } from '../../../kyc/kyc/utils/local-kyc-bypass';
import { randomUUID } from 'crypto';
import { hasRole } from '../../../../common/security/access';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { LoginHistory } from '../../entities/login-history.entity';
import { ProfileService } from '../../../users/profile/services/profile.service';
import { RolesService } from '../../../users/roles/services/roles.service';
import { User } from '../../../users/entities/user.entity';
import { OtpPurpose } from '../../../shared/enums/otp-purpose.enum';
import { OtpService } from '../../../shared/services/otp/otp.service';
import { OtpType } from '../../../shared/enums/otp-type.enum';
import { DeviceType } from '../../../shared/enums/device-type.enum';
import { DeviceSessionService } from '../../../shared/services/auth/device-session.service';
import { LoginRequestDto, LoginResponseDto, VerifyOtpDto } from '../dto';
import { AgentCompanyProfileService } from '../../../users/company-profile/service/agent-company-profile.service';
import { UserInfoDto } from '../dto/user-info.dto';
import { UserType } from '../../../users/enums/usertype';
import { GoogleOAuthService } from '../../services/google-oauth.service';
import { DeviceInfoDto } from '../dto/device-info.dto';
import { JwtAuthService } from '../../services/jwt-auth.service';

@Injectable()
export class LoginService {
  private readonly logger = new Logger(LoginService.name);

  constructor(
    @InjectRepository(LoginHistory)
    private loginHistoryRepository: Repository<LoginHistory>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private roleService: RolesService,
    private usersService: ProfileService,
    private agentCompanyProfileService: AgentCompanyProfileService,
    private otpService: OtpService,
    private jwtAuth: JwtAuthService,
    private deviceSessionService: DeviceSessionService,
    private googleOAuthService: GoogleOAuthService,
    @Optional() private readonly configService?: ConfigService
  ) {}

  async login(
    dto: LoginRequestDto,
    ipAddress?: string,
    userAgent?: string
  ): Promise<LoginResponseDto> {
    try {
      const { email, phoneNumber, password, device } = dto;

      if (!email && !phoneNumber) {
        throw new UnauthorizedException(
          'Either email or phone number is required'
        );
      }

      let user: User | null = null;
      if (email) {
        user = await this.usersService.findByEmail(email);
      } else if (phoneNumber) {
        user = await this.usersService.findByPhoneNumber(phoneNumber);
      }

      if (!user) {
        await this.logLoginAttempt(
          null,
          false,
          'User not found',
          ipAddress,
          userAgent
        );
        throw new UnauthorizedException('Invalid credentials');
      }

      if (!user.isActive) {
        await this.logLoginAttempt(
          user,
          false,
          'Account deactivated',
          ipAddress,
          userAgent
        );
        throw new UnauthorizedException('Invalid credentials');
      }

      const passwordHash = await this.usersService.getPasswordHash(user.id);
      const isPasswordValid = passwordHash
        ? await bcrypt.compare(password, passwordHash)
        : false;

      if (!isPasswordValid) {
        await this.logLoginAttempt(
          user,
          false,
          'Invalid password',
          ipAddress,
          userAgent
        );
        throw new UnauthorizedException('Invalid credentials');
      }

      // Determine device type
      const deviceType = this.mapDeviceType(device?.deviceType);

      const tokens = await this.startSession(
        user,
        deviceType,
        device,
        ipAddress,
        userAgent
      );

      await this.logLoginAttempt(
        user,
        true,
        'Login successful',
        ipAddress,
        userAgent
      );

      return {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        user: await this.mapUserToUserInfoDto(user)
      };
    } catch (error) {
      throw this.toSafeError(error, 'Login failed');
    }
  }

  async googleCallBack(code: string, state: string): Promise<LoginResponseDto> {
    try {
      // 🔐 0. Decrypt & validate OAuth state INSIDE service
      const { device, ipAddress, userAgent, referralCode } =
        this.googleOAuthService.decryptAndValidateState(state);

      // 1. Verify Google identity
      const { googleId, email } =
        await this.googleOAuthService.verifyCode(code);

      // 2. Find user by googleId FIRST
      let user = await this.userRepository.findOne({
        where: { googleId }
      });

      // 3. Check if user exists by email if not found by googleId
      if (!user) {
        const emailUser = await this.userRepository.findOne({
          where: { email }
        });

        if (emailUser?.googleId) {
          throw new UnauthorizedException(
            'This email is linked to a different Google account'
          );
        }

        // Anyone can sign up with someone else's address. Linking to such an
        // account would share it between the two of them.
        if (emailUser?.isActive && !emailUser.isEmailVerified) {
          throw new UnauthorizedException(
            'An account with this email exists, but its email address is not verified. Please log in with your mobile number.'
          );
        }

        if (emailUser?.isActive) {
          // LINK existing local user: the address is verified on both sides
          emailUser.googleId = googleId;
          user = await this.userRepository.save(emailUser);
        } else {
          user = emailUser; // refused below when deactivated
        }
      }

      // 4. If user not found → new Google user (registration flow)
      if (!user) {
        return {
          isExistingUser: false,
          // Signed, so that signup cannot claim someone else's Google account
          googleId: this.jwtAuth.issueGoogleSignupToken(googleId, email),
          email,
          referralCode
        };
      }

      // 5. Active check (same as login)
      if (!user.isActive) {
        await this.logLoginAttempt(
          user,
          false,
          'Account deactivated',
          ipAddress,
          userAgent
        );
        throw new UnauthorizedException('Invalid credentials');
      }

      // 6. Device type
      const deviceType = this.mapDeviceType(device?.deviceType);

      const tokens = await this.startSession(
        user,
        deviceType,
        device,
        ipAddress,
        userAgent
      );

      // 9. Login log
      await this.logLoginAttempt(
        user,
        true,
        'Google login successful',
        ipAddress,
        userAgent
      );

      // 10. Return SAME response shape as login()
      return {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        user: await this.mapUserToUserInfoDto(user),
        isExistingUser: true
      };
    } catch (error) {
      throw this.toSafeError(error, 'Login failed');
    }
  }

  async startGoogleAuth(
    ipAddress: string,
    userAgent: string,
    device: DeviceInfoDto,
    referralCode?: string
  ) {
    const state = this.googleOAuthService.buildEncryptedState({
      device: device,
      ipAddress: ipAddress,
      userAgent: userAgent,
      referralCode: referralCode
    });

    const url = this.googleOAuthService.getGoogleOAuthUrl(state);
    return url;
  }

  async verifyLoginOtp(
    dto: VerifyOtpDto,
    ipAddress?: string,
    userAgent?: string
  ): Promise<LoginResponseDto> {
    try {
      let otpPurpose: OtpPurpose = OtpPurpose.LOGIN;
      let user = await this.usersService.findByPhoneNumber(dto.phoneNumber);
      let isNewUser = false;

      if (!user) {
        otpPurpose = OtpPurpose.REGISTRATION;
        isNewUser = true;
      }

      // Verify OTP
      const otpVerification = await this.otpService.verifyOtp(
        dto.phoneNumber,
        dto.otp,
        otpPurpose,
        ipAddress
      );

      if (!otpVerification.isValid) {
        await this.logLoginAttempt(
          user,
          false,
          'Invalid or expired OTP',
          ipAddress,
          userAgent
        );
        throw new UnauthorizedException('Invalid or expired OTP');
      }

      // Create new user if registration
      if (isNewUser) {
        if (!dto.user) {
          throw new UnauthorizedException(
            'User details required for registration'
          );
        }

        user = await this.usersService.createWithReferral({
          email: dto.user?.email,
          firstName: dto.user?.firstName,
          lastName: dto.user?.lastName,
          phoneNumber: dto.phoneNumber,
          isActive: true,
          referredByCode: dto.user?.referralCode
        });
      }

      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      if (!user.isActive) {
        await this.logLoginAttempt(
          user,
          false,
          'Account deactivated',
          ipAddress,
          userAgent
        );
        throw new UnauthorizedException('Account deactivated');
      }

      // ✅ UPDATE PHONE VERIFICATION STATUS
      if (!user.isPhoneVerified) {
        await this.userRepository.update(user.id, {
          isPhoneVerified: true,
          phoneVerifiedAt: new Date()
        });
        user.isPhoneVerified = true;
        user.phoneVerifiedAt = new Date();
      }

      // Determine device type
      const deviceType = this.mapDeviceType(dto.device?.deviceType);

      const tokens = await this.startSession(
        user,
        deviceType,
        dto.device,
        ipAddress,
        userAgent
      );

      await this.logLoginAttempt(
        user,
        true,
        'OTP login successful',
        ipAddress,
        userAgent
      );

      return {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        user: await this.mapUserToUserInfoDto(user)
      };
    } catch (error) {
      throw this.toSafeError(error, 'Login failed');
    }
  }

  /**
   * Exchanges a refresh token for a new pair. Each token works once; presenting
   * one that was already exchanged means it leaked, so the session is closed.
   */
  async refreshTokens(
    presented: { id: string; sid: string; dt?: string; token: string },
    requestedUserId?: string
  ): Promise<LoginResponseDto> {
    if (requestedUserId && requestedUserId !== presented.id) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.usersService.findById(presented.id);
    if (!user?.isActive) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokens = this.jwtAuth.generateTokenPair(
      user.id,
      user.roles || [UserType.BUYER.toString()],
      presented.dt,
      false,
      presented.sid
    );

    const rotated = await this.deviceSessionService.rotateRefreshToken(
      user.id,
      presented.sid,
      JwtAuthService.hashToken(presented.token),
      JwtAuthService.hashToken(tokens.refreshToken)
    );
    if (!rotated) {
      await this.deviceSessionService.deactivateSession(user.id, presented.sid);
      throw new UnauthorizedException('Invalid refresh token');
    }

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      user: await this.mapUserToUserInfoDto(user)
    };
  }

  /** `tokenUserId` comes from the signed public token, not from the client. */
  async upgradeJwtAuthByUserId(
    tokenUserId: string | undefined,
    userId: string,
    rolesAllowed: string[] = ['USER'],
    deviceType: DeviceType = DeviceType.WEB
  ): Promise<LoginResponseDto> {
    if (!tokenUserId || tokenUserId !== userId) {
      throw new ForbiddenException('Token was not issued for this user');
    }

    const user = await this.usersService.findById(userId);
    if (!user?.isActive) {
      throw new UnauthorizedException('Account deactivated');
    }

    const userRoles = user.roles || [UserType.BUYER.toString()];
    if (!hasRole({ roles: userRoles }, ...rolesAllowed)) {
      throw new UnauthorizedException(
        'Insufficient role to upgrade authentication'
      );
    }

    const tokens = await this.startSession(user, deviceType);

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      user: await this.mapUserToUserInfoDto(user)
    };
  }

  async signOut(
    userId: string,
    deviceId?: string,
    currentSessionId?: string
  ): Promise<{ message: string }> {
    if (deviceId) {
      await this.deviceSessionService.deactivateSession(userId, deviceId);
      // The token being used to sign out must stop working in every case.
      if (currentSessionId && currentSessionId !== deviceId) {
        await this.deviceSessionService.deactivateSession(
          userId,
          currentSessionId
        );
      }
    } else {
      // Deactivate all sessions
      await this.deviceSessionService.deactivateAllUserSessions(userId);
    }
    return { message: 'Signed out successfully' };
  }

  // Every login gets a session, so that every token can be revoked.
  private async startSession(
    user: User,
    deviceType: DeviceType,
    device?: DeviceInfoDto,
    ipAddress?: string,
    userAgent?: string
  ) {
    const deviceId = device?.deviceId || `${deviceType}:${randomUUID()}`;
    const tokens = this.jwtAuth.generateTokenPair(
      user.id,
      user.roles || [UserType.BUYER.toString()],
      deviceType,
      false,
      deviceId
    );
    await this.deviceSessionService.createOrUpdateSession(
      user.id,
      {
        deviceType,
        deviceId,
        platform: device?.platform,
        firebaseToken: device?.firebaseToken,
        userAgent,
        ipAddress
      },
      JwtAuthService.hashToken(tokens.refreshToken)
    );
    return tokens;
  }

  // Details go to the log; the client only learns that the request failed.
  private toSafeError(error: unknown, message: string): HttpException {
    if (error instanceof HttpException) return error;
    this.logger.error(message, error instanceof Error ? error.stack : undefined);
    return new InternalServerErrorException(message);
  }

  // ✅ UPDATED: Consistent user mapping with all fields
  async mapUserToUserInfoDto(user: User): Promise<UserInfoDto> {
    const dto = new UserInfoDto();

    dto.id = user.id;
    dto.email = user.email;
    dto.phoneNumber = user.phoneNumber;
    dto.firstName = user.firstName;
    dto.lastName = user.lastName;
    dto.isActive = user.isActive ?? false;
    dto.roles = user.roles ?? [];

    // ✅ Verification Status
    dto.isEmailVerified = user.isEmailVerified ?? false;
    dto.isPhoneVerified = user.isPhoneVerified ?? false;
    dto.isKycVerified = user.isKycVerified ?? false;
    if (isLocalKycBypassEnabled(this.configService)) {
      dto.localKycBypass = true;
    }

    // ✅ Profile Picture
    dto.profilePicture = user.profilePicture || '';

    // ✅ Referral Code
    dto.referralCode = user.referralCode || '';

    // Agent Profile
    dto.agent = undefined;

    const agentProfiles = await this.agentCompanyProfileService.findAllByUserId(
      user.id,
      {}
    );
    if (agentProfiles && agentProfiles.length > 0) {
      const agent = agentProfiles[0];
      dto.agent = {
        agent_id: agent.id,
        agent_name: agent.companyName,
        agent_profile_name: agent.profileName
      };
    }

    return dto;
  }

  // Helper to map device type string to enum
  private mapDeviceType(deviceType?: string): DeviceType {
    switch (deviceType?.toLowerCase()) {
      case 'mobile':
        return DeviceType.MOBILE;
      case 'ios':
        return DeviceType.IOS;
      case 'android':
        return DeviceType.ANDROID;
      case 'web':
      default:
        return DeviceType.WEB;
    }
  }

  private async logLoginAttempt(
    user: User | null,
    success: boolean,
    details: string,
    ipAddress: string = 'unknown',
    userAgent: string = 'unknown'
  ): Promise<void> {
    try {
      const loginHistory = this.loginHistoryRepository.create({
        user,
        ipAddress,
        userAgent
      });
      await this.loginHistoryRepository.save(loginHistory);
    } catch (error) {
      this.logger.error('Failed to log login attempt', error?.stack);
    }
  }

  async sendLoginOtp(
    phoneNumber: string,
    optTypes: OtpType[],
    ipAddress?: string,
    userAgent?: string
  ): Promise<{ message: string; isExistingUser: boolean }> {
    try {
      const user = await this.usersService.findByPhoneNumber(phoneNumber);

      const message = await this.otpService.generateAndSendOtp(
        phoneNumber,
        user?.email,
        user ? OtpPurpose.LOGIN : OtpPurpose.REGISTRATION,
        optTypes,
        user?.id,
        ipAddress,
        userAgent
      );

      return {
        ...message,
        isExistingUser: user !== null
      };
    } catch (error) {
      throw this.toSafeError(error, 'Failed to send OTP');
    }
  }
}
