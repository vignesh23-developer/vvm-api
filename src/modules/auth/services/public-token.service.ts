import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

@Injectable()
export class PublicTokenService {
  // Without a configured secret nothing can be issued or verified.
  private get secret(): string {
    const secret = process.env.PUBLIC_TOKEN_SECRET;
    if (!secret || secret.length < 16) {
      throw new Error('PUBLIC_TOKEN_SECRET is not configured');
    }
    return secret;
  }

  private sign(data: string): Buffer {
    return crypto.createHmac('sha256', this.secret).update(data).digest();
  }

  issue(payload: Record<string, any>, ttlSeconds = 900): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const body = { ...payload, exp };
    const data = Buffer.from(JSON.stringify(body)).toString('base64url');
    return `${data}.${this.sign(data).toString('base64url')}`;
  }

  verify(token: string): Record<string, any> {
    const [data, sig] = String(token).split('.');
    const expected = this.sign(data ?? '');
    const actual = Buffer.from(sig ?? '', 'base64url');
    if (
      actual.length !== expected.length ||
      !crypto.timingSafeEqual(actual, expected)
    ) {
      throw new Error('Invalid token');
    }
    const body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (
      typeof body.exp !== 'number' ||
      body.exp < Math.floor(Date.now() / 1000)
    ) {
      throw new Error('Token expired');
    }
    return body;
  }
}
