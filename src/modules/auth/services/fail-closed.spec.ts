import { ConfigService } from '@nestjs/config';
import { RazorpayService } from '../../shared/services/payment/razorpay.service';
import { GoogleOAuthService } from './google-oauth.service';
import { PublicTokenService } from './public-token.service';

/** Missing configuration must disable a feature, never its checks. */
describe('missing secrets', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('disable payments', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const service = new RazorpayService(new ConfigService({}));
    await expect(service.verifySignature('order_1', 'pay_1', 'x')).rejects.toThrow('not configured');
    await expect(service.verifyWebhookSignature('{}', 'x')).rejects.toThrow('not configured');
  });

  it('disable public tokens', () => {
    const service = new PublicTokenService();
    delete process.env.PUBLIC_TOKEN_SECRET;
    expect(() => service.issue({ userId: 'u' })).toThrow('not configured');
    process.env.PUBLIC_TOKEN_SECRET = 'unit-test-only-secret';
    const token = service.issue({ userId: 'u' });
    expect(service.verify(token).userId).toBe('u');
    expect(() => service.verify(`${token}x`)).toThrow();
    expect(() => service.verify(service.issue({ userId: 'u' }, -5))).toThrow('expired');
  });

  it('disable Google sign-in', () => {
    const service = new GoogleOAuthService();
    for (const value of ['', 'short', 'z'.repeat(64)]) {
      process.env.OAUTH_STATE_SECRET = value;
      expect(() => service.buildEncryptedState({})).toThrow('unavailable');
    }
  });
});
