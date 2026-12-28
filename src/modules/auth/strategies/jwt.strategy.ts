import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { DeviceSessionService } from '../../shared/services/auth/device-session.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly sessions: DeviceSessionService
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      algorithms: ['HS256'],
      secretOrKey: config.getOrThrow<string>('JWT_SECRET')
    });
  }

  async validate(payload: any) {
    // Only validate access tokens, not refresh tokens
    if (payload.typ !== 'access' || !payload.sub) {
      throw new UnauthorizedException('Invalid token type');
    }

    // Deactivation and role changes apply immediately, not at token expiry.
    // Tokens issued before sessions were tracked carry no sid; they last 2h.
    const [user, sessionActive] = await Promise.all([
      this.users.findOne({
        where: { id: payload.sub },
        select: ['id', 'isActive', 'roles']
      }),
      payload.sid
        ? this.sessions.isSessionActive(payload.sub, payload.sid)
        : true
    ]);
    if (!user?.isActive || !sessionActive) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    // Normalize to expose `id` consistently throughout the app
    return {
      id: payload.sub,
      sub: payload.sub,
      sid: payload.sid,
      roles: user.roles ?? [],
      dt: payload.dt,
      typ: payload.typ,
      iat: payload.iat,
      exp: payload.exp
    };
  }
}
