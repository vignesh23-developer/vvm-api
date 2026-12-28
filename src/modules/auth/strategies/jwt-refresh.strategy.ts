import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

@Injectable()
export class JwtRefreshStrategy extends PassportStrategy(
  Strategy,
  'jwt-refresh'
) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      algorithms: ['HS256'],
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      passReqToCallback: true
    });
  }

  validate(req: Request, payload: any) {
    // The session is checked and rotated in LoginService.refreshTokens.
    if (payload.typ !== 'refresh' || !payload.sub || !payload.sid) {
      throw new UnauthorizedException('Refresh token required');
    }
    return {
      id: payload.sub,
      sub: payload.sub,
      sid: payload.sid,
      dt: payload.dt,
      typ: payload.typ,
      token: ExtractJwt.fromAuthHeaderAsBearerToken()(req)
    };
  }
}
