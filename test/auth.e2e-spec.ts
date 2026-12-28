import { createCipheriv, randomBytes, randomInt, randomUUID } from 'crypto';
import { hash } from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { PASSWORD, startApp, TestApp } from './support/app';
import { ID, routes } from './support/routes';
import { GoogleOAuthService } from '../src/modules/auth/services/google-oauth.service';
import { OtpService } from '../src/modules/shared/services/otp/otp.service';
import { JwtAuthService } from '../src/modules/auth/services/jwt-auth.service';

/** Every route that may be called without signing in. Extend with care. */
const PUBLIC = new Set([
  'GET /',
  'GET /health',
  'GET /home',
  'GET /ads/:adId/images',
  'POST /forgot-password',
  'PATCH /forgot-password/reset',
  'POST /login',
  'POST /login/send-otp',
  'POST /login/verify-otp',
  'GET /login/google',
  'GET /login/google/callback',
  'POST /register',
  'POST /register/send-otp',
  'GET /master/ads-category',
  'GET /master/ads-category/:id',
  'GET /master/feature-categories',
  'GET /master/feature-categories/:id',
  'GET /master/feature-categories/:id/options',
  'GET /master/feature-groups',
  'GET /master/feature-groups/:id',
  'GET /master/property-categories',
  'GET /master/property-categories/:id',
  'GET /master/property-mapping/:propertyCategoryId',
  'POST /newsletters',
  'GET /properties/:id',
  // Declared after `:id`, so Express never reaches them (400 for everyone)
  'GET /properties/boosted',
  'GET /properties/top-listings',
  'GET /properties/enhanced',
  'GET /property-media/:propId',
  'GET /reviews',
  'GET /reviews/:id',
  'GET /public/plans',
  'GET /public/plans/:id',
  'GET /subscription-items',
  'GET /subscription-items/:id',
  'GET /subscription-plans',
  'GET /subscription-plans/:id',
  'POST /payments/razorpay/webhook' // authenticated by its signature
]);
const PUBLIC_PREFIX = /^(GET|POST) \/(properties\/search|search)(\/|$)/;

describe('Authentication and roles', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t?.app.close());

  it('rejects anonymous calls to every route that is not listed as public', async () => {
    const all = routes(t);
    expect(all.length).toBeGreaterThan(200);
    const open: string[] = [];
    for (const r of all) {
      if (PUBLIC.has(r.key) || PUBLIC_PREFIX.test(r.key)) continue;
      const res = await t.call(r.method, r.url);
      if (res.status !== 401) open.push(`${r.key} -> ${res.status}`);
    }
    // upgrade-jwt is closed too, but its strategy is not registered (500)
    expect(open.filter((o) => !o.startsWith('POST /login/upgrade-jwt'))).toEqual([]);
  });

  it('rejects buyers and agents on every admin route', async () => {
    const buyer = await t.createUser(['BUYER']);
    const agent = await t.createUser(['AGENT']);
    const adminRoutes = routes(t).filter((r) => r.roles?.includes('ADMIN'));
    expect(adminRoutes.length).toBeGreaterThan(70);
    const open: string[] = [];
    for (const r of adminRoutes) {
      for (const who of [buyer, agent]) {
        const res = await t.call(r.method, r.url, who);
        if (res.status !== 403) open.push(`${r.key} -> ${res.status}`);
      }
    }
    expect(open).toEqual([]);
  });

  it('lets an admin through', async () => {
    const admin = await t.createUser(['ADMIN']);
    await t.call('GET', '/roles', admin).expect(200);
    await t.call('GET', '/property-approvals', admin).expect(200);
    await t.call('GET', '/newsletters', admin).expect(200);
  });

  describe('access tokens', () => {
    it('rejects expired, forged, unsigned and wrong-type tokens', async () => {
      const u = await t.createUser();
      const jwt = new JwtService({ secret: process.env.JWT_SECRET });
      const payload = { sub: u.id, roles: ['ADMIN'], typ: 'access' };
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const bad = [
        jwt.sign(payload, { expiresIn: -10 }),
        new JwtService({ secret: 'some-other-secret-value' }).sign(payload),
        jwt.sign(payload, { algorithm: 'HS512' }),
        `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.`,
        u.refreshToken
      ];
      for (const token of bad) await t.call('GET', '/profile', token).expect(401);
      await t.call('GET', '/profile', u).expect(200);
    });

    it('takes roles from the database, not from the token', async () => {
      const u = await t.createUser(['ADMIN']);
      await t.call('GET', '/roles', u).expect(200);
      await t.db.query(`update users set roles = '{BUYER}' where id = $1`, [u.id]);
      await t.call('GET', '/roles', u).expect(403);
    });

    it('stops working when the account is deactivated', async () => {
      const u = await t.createUser();
      await t.db.query('update users set "isActive" = false where id = $1', [u.id]);
      await t.call('GET', '/profile', u).expect(401);
    });

    it('stops working after sign-out', async () => {
      const u = await t.createUser();
      await t.call('POST', '/login/sign-out', u, { userId: u.id }).expect(200);
      await t.call('GET', '/profile', u).expect(401);
      await t.call('POST', '/login/refresh-token', u.refreshToken, { userId: u.id }).expect(401);
    });
  });

  describe('refresh tokens', () => {
    it('exchanges a refresh token for a new pair', async () => {
      const u = await t.createUser();
      const res = await t.call('POST', '/login/refresh-token', u.refreshToken, { userId: u.id }).expect(200);
      expect(res.body.data.refreshToken).not.toBe(u.refreshToken);
      await t.call('GET', '/profile', res.body.data.accessToken).expect(200);
    });

    it('refuses an access token', async () => {
      const u = await t.createUser();
      await t.call('POST', '/login/refresh-token', u.accessToken, { userId: u.id }).expect(401);
    });

    it('refuses a refresh token used for another account', async () => {
      const [a, b] = [await t.createUser(), await t.createUser()];
      await t
        .call('POST', '/login/refresh-token', a.refreshToken, { userId: b.id })
        .expect(401);
    });

    it('closes the session when a used token is presented again', async () => {
      const u = await t.createUser();
      const next = await t.call('POST', '/login/refresh-token', u.refreshToken, { userId: u.id }).expect(200);
      await t.call('POST', '/login/refresh-token', u.refreshToken, { userId: u.id }).expect(401);
      await t.call('GET', '/profile', next.body.data.accessToken).expect(401);
      await t.call('POST', '/login/refresh-token', next.body.data.refreshToken, { userId: u.id }).expect(401);
    });

    it('is exchanged only once by parallel requests', async () => {
      const u = await t.createUser();
      const codes = await Promise.all(
        [1, 2, 3, 4].map(() =>
          t.call('POST', '/login/refresh-token', u.refreshToken, { userId: u.id }).then((r) => r.status)
        )
      );
      expect(codes.filter((c) => c === 200)).toHaveLength(1);
    });
  });

  describe('password login and reset', () => {
    it('logs in without exposing the hash', async () => {
      const u = await t.createUser();
      const res = await t
        .call('POST', '/login', null, { email: u.user.email, password: PASSWORD })
        .expect(200);
      expect(JSON.stringify(res.body)).not.toMatch(/\$2[aby]\$|passwordHash/);
      await t.call('GET', '/profile', res.body.data.accessToken).expect(200);
    });

    it('signs every device out after a password reset', async () => {
      const u = await t.createUser();
      await addOtp(u.user.phoneNumber, 'forgot_password', '482913');
      await t
        .call('PATCH', '/forgot-password/reset', null, {
          phoneNumber: u.user.phoneNumber,
          otp: '482913',
          newPassword: 'Another1Pass!'
        })
        .expect(200);
      await t.call('GET', '/profile', u).expect(401);
      await t.call('POST', '/login/refresh-token', u.refreshToken, { userId: u.id }).expect(401);
      await t
        .call('POST', '/login', null, { email: u.user.email, password: PASSWORD })
        .expect(401);
    });

    it('signs the other devices out after a password change', async () => {
      const u = await t.createUser();
      const other = await t.call('POST', '/login', null, {
        email: u.user.email,
        password: PASSWORD,
        device: { deviceType: 'web', deviceId: 'other-device' }
      });
      const token = other.body.data.accessToken;
      await t.call('GET', '/profile', token).expect(200);
      const res = await t.call('POST', '/profile/update-password', u, {
        currentPassword: PASSWORD,
        newPassword: 'Another1Pass!',
        confirmPassword: 'Another1Pass!'
      });
      expect(res.status).toBeLessThan(300);
      await t.call('GET', '/profile', token).expect(401);
      await t.call('GET', '/profile', u).expect(200);
    });
  });

  const addOtp = (phoneNumber: string, purpose: string, code: string) =>
    t.insert('otps', {
      phoneNumber,
      purpose,
      code,
      otpTypes: '{sms_otp}',
      expiresAt: new Date(Date.now() + 600_000)
    });

  describe('one-time codes', () => {
    const verify = (phoneNumber: string, otp: string) =>
      // straight to the service: the HTTP limit is tested separately
      (t.app.get(OtpService, { strict: false }) as OtpService)
        .verifyOtp(phoneNumber, otp, 'login' as any)
        .then(() => true, () => false);

    it('allows five guesses in total, also in parallel', async () => {
      const phone = `9${randomInt(1e8, 1e9)}`;
      const otp = await addOtp(phone, 'login', '482913');
      await Promise.all(Array.from({ length: 20 }, () => verify(phone, '000000')));
      expect((await t.row('otps', otp.id)).attemptCount).toBe(5);
      expect(await verify(phone, '482913')).toBe(false);
    });

    it('works once', async () => {
      const phone = `9${randomInt(1e8, 1e9)}`;
      await addOtp(phone, 'login', '482913');
      const results = await Promise.all([1, 2, 3].map(() => verify(phone, '482913')));
      expect(results.filter(Boolean)).toHaveLength(1);
    });
  });

  describe('Google sign-in', () => {
    const callback = (state: string) =>
      t.call('GET', `/login/google/callback?code=x&state=${encodeURIComponent(state)}`);
    const start = async () => {
      const res = await t.call('GET', '/login/google').expect(200);
      return new URL(res.body.data.url).searchParams;
    };
    const google = (googleId: string, email: string) =>
      jest
        .spyOn(t.app.get(GoogleOAuthService, { strict: false }), 'verifyCode')
        .mockResolvedValue({ googleId, email });

    it('uses the configured redirect URI', async () => {
      expect((await start()).get('redirect_uri')).toBe(process.env.GOOGLE_REDIRECT_URI);
    });

    it('rejects a missing, forged, expired or reused state', async () => {
      const u = await t.createUser(['BUYER'], { isEmailVerified: true });
      google(`g-${randomUUID()}`, u.user.email);
      const seal = (payload: object, key: Buffer) => {
        const iv = randomBytes(12);
        const c = createCipheriv('aes-256-gcm', key, iv);
        const data = Buffer.concat([c.update(JSON.stringify(payload)), c.final()]);
        return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
      };
      const key = Buffer.from(process.env.OAUTH_STATE_SECRET!, 'hex');
      const fresh = { exp: Date.now() + 60_000, nonce: randomUUID() };
      for (const state of [
        '',
        'garbage',
        seal(fresh, randomBytes(32)),
        seal({ ...fresh, exp: Date.now() - 1 }, key),
        seal({ exp: fresh.exp }, key)
      ]) {
        await callback(state).expect(401);
      }
      const good = (await start()).get('state')!;
      await callback(good).expect(302);
      await callback(good).expect(401);
    });

    it('does not take over an account linked to another Google identity', async () => {
      const u = await t.createUser(['BUYER'], { googleId: `g-${randomUUID()}`, isEmailVerified: true });
      google(`g-${randomUUID()}`, u.user.email);
      await callback((await start()).get('state')!).expect(401);
      expect((await t.row('users', u.id)).googleId).toBe(u.user.googleId);
    });

    it('accepts a Google id at signup only when we signed it', async () => {
      const phoneNumber = `9${randomInt(1e8, 1e9)}`;
      await addOtp(phoneNumber, 'registration', '482913');
      const body = { phoneNumber, otp: '482913', firstName: 'New', lastName: 'User' };
      const victim = `g-${randomUUID()}`;
      await t.call('POST', '/register', null, { ...body, googleId: victim }).expect(400);

      const email = `${randomUUID().slice(0, 8)}@example.test`;
      const signed = t.app
        .get(JwtAuthService, { strict: false })
        .issueGoogleSignupToken(victim, email);
      await t
        .call('POST', '/register', null, { ...body, googleId: signed, email: 'x@evil.test' })
        .expect(400);
      const ok = await t.call('POST', '/register', null, { ...body, googleId: signed, email });
      expect(ok.status).toBe(201);
      expect((await t.row('users', ok.body.data.id)).googleId).toBe(victim);
    });

    it('links an existing account, keeps it on the next visit, and skips deactivated ones', async () => {
      const u = await t.createUser(['BUYER'], { isEmailVerified: true });
      const googleId = `g-${randomUUID()}`;
      google(googleId, u.user.email);
      await callback((await start()).get('state')!).expect(302);
      expect(await t.row('users', u.id)).toMatchObject({ googleId, isEmailVerified: true });
      await callback((await start()).get('state')!).expect(302);

      const off = await t.createUser(['BUYER'], { isActive: false, isEmailVerified: true });
      google(`g-${randomUUID()}`, off.user.email);
      await callback((await start()).get('state')!).expect(401);
      expect((await t.row('users', off.id)).googleId).toBeNull();
    });

    it('does not link an account whose own email address was never verified', async () => {
      // Someone signs up with another person's address and their own phone ...
      const phoneNumber = `9${randomInt(1e8, 1e9)}`;
      const email = `${randomUUID().slice(0, 8)}@example.test`;
      await addOtp(phoneNumber, 'registration', '482913');
      const body = { phoneNumber, otp: '482913', firstName: 'Mo', lastName: 'Bile', email, password: 'Another1Pass!', isEmailVerified: true };
      const { id } = (await t.call('POST', '/register', null, body).expect(201)).body.data;
      const before = await t.row('users', id);
      expect(before.isEmailVerified).toBe(false);

      // ... and later that person signs in with Google
      google(`g-${randomUUID()}`, email);
      const res = await callback((await start()).get('state')!).expect(401);
      expect(JSON.stringify(res.body)).toMatch(/not verified.*mobile number/);
      expect(await t.row('users', id)).toEqual(before);
      await t.call('POST', '/login', null, { phoneNumber, password: 'Another1Pass!' }).expect(200);
    });

    it('asks for a new verification after the address was changed', async () => {
      const u = await t.createUser(['BUYER'], { isEmailVerified: true, emailVerifiedAt: new Date() });
      const email = `${randomUUID().slice(0, 8)}@example.test`;
      await t.call('PATCH', '/profile', u, { email }).expect(200);
      google(`g-${randomUUID()}`, email);
      await callback((await start()).get('state')!).expect(401);
      expect((await t.row('users', u.id)).googleId).toBeNull();
    });

    it('links nothing unless Google confirms a verified email address', async () => {
      jest.restoreAllMocks(); // the real verifyCode(), with Google's answer replaced
      const u = await t.createUser(['BUYER'], { isEmailVerified: true });
      const { client } = t.app.get(GoogleOAuthService, { strict: false }) as any;
      const getToken = jest.spyOn(client, 'getToken').mockResolvedValue({ tokens: { id_token: 'x' } } as never);
      const verify = jest.spyOn(client, 'verifyIdToken');
      const sub = `g-${randomUUID()}`;
      const email = u.user.email;
      for (const payload of [
        undefined,
        { email, email_verified: true },
        { sub, email },
        { sub, email, email_verified: false },
        { sub, email, email_verified: 'false' },
        { sub, email_verified: true }
      ]) {
        verify.mockResolvedValue({ getPayload: () => payload } as never);
        await callback((await start()).get('state')!).expect(401);
      }
      verify.mockRejectedValue(new Error('Wrong audience') as never);
      const bad = await callback((await start()).get('state')!);
      expect(bad.status).toBeGreaterThanOrEqual(400);
      getToken.mockResolvedValue({ tokens: {} } as never);
      await callback((await start()).get('state')!).expect(401);
      expect((await t.db.query('select 1 from users where "googleId" = $1', [sub]))).toHaveLength(0);

      getToken.mockResolvedValue({ tokens: { id_token: 'x' } } as never);
      verify.mockReset();
      verify.mockResolvedValue({ getPayload: () => ({ sub, email, email_verified: true }) } as never);
      await callback((await start()).get('state')!).expect(302);
      expect(verify).toHaveBeenCalledWith({ idToken: 'x', audience: process.env.GOOGLE_CLIENT_ID });
      expect((await t.row('users', u.id)).googleId).toBe(sub);
    });
  });

  describe('mobile number as login ID', () => {
    const GOOD = 'Another1Pass!';
    const newPhone = () => `9${randomInt(1e8, 1e9)}`;
    const register = async (phoneNumber: string, body: object, otp = '482913') => {
      await addOtp(phoneNumber, 'registration', '482913');
      return t.call('POST', '/register', null, { phoneNumber, otp, firstName: 'Mo', lastName: 'Bile', ...body });
    };
    const login = (phoneNumber: string, password: string, extra = {}) =>
      t.call('POST', '/login', null, { phoneNumber, password, ...extra });

    it('registers and logs in without Google or an email address', async () => {
      const phone = newPhone();
      // Forms send the untouched email field as ''
      const res = await register(phone, { email: '', password: GOOD });
      expect(res.status).toBe(201);
      expect(JSON.stringify(res.body)).not.toMatch(/\$2[aby]\$|Another1Pass/);
      const row = await t.row('users', res.body.data.id);
      expect(row).toMatchObject({ email: null, googleId: null, phoneNumber: phone, isPhoneVerified: true });
      expect(row.password).toMatch(/^\$2[aby]\$12\$/);
      for (const id of [phone, `+91${phone}`, `91${phone}`]) {
        const ok = await login(id, GOOD, { email: '' }).expect(200);
        await t.call('GET', '/profile', ok.body.data.accessToken).expect(200);
      }
      await login(phone, 'Another1Pass?').expect(401);
      await login(newPhone(), GOOD).expect(401);
    });

    it('needs the code sent to that number', async () => {
      const phone = newPhone();
      expect((await register(phone, { password: GOOD }, '000000')).status).toBe(400);
      expect(await t.db.query('select 1 from users where "phoneNumber" = $1', [phone])).toHaveLength(0);
    });

    it('allows one account per number, however it is written', async () => {
      const u = await t.createUser();
      const same = `+91${u.user.phoneNumber}`;
      expect((await register(same, { password: GOOD })).status).toBe(409);
      const other = await t.createUser();
      await t.call('PATCH', '/profile', other, { phoneNumber: same }).expect(409);
      expect((await t.row('users', other.id)).phoneNumber).toBe(other.user.phoneNumber);
    });

    it('lets someone who signed up with a code set a password later', async () => {
      const phone = newPhone();
      await addOtp(phone, 'registration', '482913');
      const res = await t.call('POST', '/login/verify-otp', null, {
        phoneNumber: phone, otp: '482913', user: { firstName: 'Mo', lastName: 'Bile', email: '', phoneNumber: phone }
      });
      expect(res.status).toBe(200);
      await login(phone, GOOD).expect(401); // no password yet
      const set = await t.call('POST', '/profile/update-password', res.body.data.accessToken, {
        newPassword: GOOD, confirmPassword: GOOD
      });
      expect(set.status).toBeLessThan(300);
      await login(phone, GOOD).expect(200);
      // From now on a change needs the current password
      const change = await t.call('POST', '/profile/update-password', res.body.data.accessToken, {
        newPassword: 'Third1Pass!', confirmPassword: 'Third1Pass!'
      });
      expect(change.status).toBe(400);
    });

    it('lets them recover the account by code', async () => {
      const phone = newPhone();
      expect((await register(phone, { password: GOOD })).status).toBe(201);
      await addOtp(phone, 'forgot_password', '593824');
      await t
        .call('PATCH', '/forgot-password/reset', null, { phoneNumber: `+91${phone}`, otp: '593824', newPassword: 'Third1Pass!' })
        .expect(200);
      await login(phone, GOOD).expect(401);
      await login(phone, 'Third1Pass!').expect(200);
    });

    it('refuses weak passwords at signup and reset, not at login', async () => {
      const phone = newPhone();
      for (const password of ['123456', 'password', 'NoDigits!', 'NoSpecial1', `Aa1!${'x'.repeat(47)}`]) {
        expect((await register(phone, { password })).status).toBe(400);
        await t
          .call('PATCH', '/forgot-password/reset', null, { phoneNumber: phone, otp: '482913', newPassword: password })
          .expect(400);
      }
      const old = await t.createUser(['BUYER'], { password: await hash('abc123', 4) });
      await login(old.user.phoneNumber, 'abc123').expect(200);
    });
  });
});
