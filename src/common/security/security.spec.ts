import { User } from '../../modules/users/entities/user.entity';
import { assertOwnerOrAdmin, hasRole } from './access';
import { boundedInt } from './bounded-int';
import { IMAGE_KINDS, PROPERTY_MEDIA_KINDS, validateUpload } from './file-validation';
import { allowedOrigins, parseTrustProxy, swaggerEnabled } from './http-security';
import { redactUrl } from './redact-url';
import { assertAllowedRedirect } from './redirect-url';
import { sanitizeResponse } from './sanitize-response';
import { accountTracker } from './throttle';
import { envValidationSchema } from '../../config/env.validation';

const prod = (extra = {}) =>
  ({ NODE_ENV: 'production', FRONTEND_URL: 'https://app.example.test/x', ...extra }) as NodeJS.ProcessEnv;

describe('access', () => {
  it('compares roles without regard to case', () => {
    expect(hasRole({ roles: ['admin'] }, 'ADMIN')).toBe(true);
    expect(hasRole({ roles: ['BUYER'] }, 'ADMIN')).toBe(false);
    expect(hasRole(undefined, 'ADMIN')).toBe(false);
  });
  it('admits owners and admins only', () => {
    expect(assertOwnerOrAdmin({ id: 'a' }, ['b', 'a'])).toBe('a');
    expect(assertOwnerOrAdmin({ id: 'x', roles: ['ADMIN'] }, 'a')).toBe('x');
    expect(() => assertOwnerOrAdmin({ id: 'x' }, 'a')).toThrow('permission');
    expect(() => assertOwnerOrAdmin({ id: 'x' }, [null, undefined])).toThrow('permission');
    expect(() => assertOwnerOrAdmin(undefined, undefined)).toThrow();
  });
});

describe('sanitizeResponse', () => {
  const user = () =>
    Object.assign(new User(), {
      id: 'u1', firstName: 'A', email: 'a@example.test', phoneNumber: '900', password: 'hash'
    });
  it('removes secrets at any depth, for admins too', () => {
    const out = sanitizeResponse(
      { a: [{ password: 'p', b: { refreshTokenHash: 'r', surepassToken: 's', ok: 1 } }] },
      { id: 'x', roles: ['ADMIN'] }
    );
    expect(out).toEqual({ a: [{ b: { ok: 1 } }] });
  });
  it('reduces other people to public fields', () => {
    expect(sanitizeResponse({ owner: user() }, { id: 'u2' })).toEqual({ owner: { id: 'u1', firstName: 'A' } });
    expect(sanitizeResponse(user(), { id: 'u1' })).toMatchObject({ email: 'a@example.test' });
    expect(sanitizeResponse(user(), { id: 'u1' })).not.toHaveProperty('password');
  });
  it('copes with cycles, dates and buffers', () => {
    const date = new Date();
    const o: any = { date, buf: Buffer.from('x') };
    o.self = o;
    const out: any = sanitizeResponse(o);
    expect(out.date).toBe(date);
    expect(out.self).toBe(out);
  });
});

describe('validateUpload', () => {
  const jpeg = Buffer.from('ffd8ffe000104a464946', 'hex');
  const file = (buffer: Buffer, originalname: string, mimetype: string) => ({ buffer, originalname, mimetype });
  it('takes the type from the content', () => {
    const r = validateUpload(file(jpeg, 'photo.png', 'image/png'), IMAGE_KINDS, 1000);
    expect(r.contentType).toBe('image/jpeg');
    expect(r.safeName).toMatch(/^[0-9a-f-]{36}\.jpg$/);
  });
  it.each([
    [jpeg, 'photo.html', 'image/jpeg'],
    [jpeg, 'photo.jpg', 'text/html'],
    [Buffer.from('<svg/>'), 'a.svg', 'image/svg+xml'],
    [Buffer.from('MZ\x90'), 'a.jpg', 'image/jpeg'],
    [Buffer.alloc(0), 'a.jpg', 'image/jpeg']
  ])('refuses mismatched content (%#)', (b, n, m) => {
    expect(() => validateUpload(file(b, n, m), PROPERTY_MEDIA_KINDS, 1000)).toThrow();
  });
  it('enforces size and the allowed kinds', () => {
    expect(() => validateUpload(file(jpeg, 'a.jpg', 'image/jpeg'), IMAGE_KINDS, 5)).toThrow('limit');
    const pdf = file(Buffer.from('%PDF-1.7'), 'a.pdf', 'application/pdf');
    expect(() => validateUpload(pdf, IMAGE_KINDS, 1000)).toThrow();
    expect(validateUpload(pdf, PROPERTY_MEDIA_KINDS, 1000).extension).toBe('pdf');
  });
});

describe('configuration', () => {
  it('builds the origin list from the environment', () => {
    expect(allowedOrigins(prod({ CORS_ORIGINS: 'https://a.test/, junk,*' }))).toEqual([
      'https://a.test', 'https://app.example.test'
    ]);
  });
  it('never trusts every proxy', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(() => parseTrustProxy('true')).toThrow();
  });
  it('hides Swagger in production unless asked', () => {
    expect(swaggerEnabled(prod())).toBe(false);
    expect(swaggerEnabled(prod({ SWAGGER_ENABLED: 'true' }))).toBe(true);
  });
  it('refuses to start without a real JWT secret', () => {
    const env = { DB_HOST: 'x', DB_USER: 'x', DB_NAME: 'x' };
    for (const JWT_SECRET of [undefined, 'short', 'changeme-changeme']) {
      expect(envValidationSchema.validate({ ...env, JWT_SECRET }).error).toBeDefined();
    }
    expect(envValidationSchema.validate({ ...env, JWT_SECRET: 'x'.repeat(32) }).error).toBeUndefined();
  });
});

describe('assertAllowedRedirect', () => {
  const env = prod({ KYC_REDIRECT_PREFIXES: 'myapp://kyc,https://evil.test' });
  it.each([undefined, 'https://app.example.test/done', 'myapp://kyc/done'])('accepts %s', (u) => {
    expect(() => assertAllowedRedirect(u, env)).not.toThrow();
  });
  it.each([
    'https://evil.test/', 'https://app.example.test.evil.test', 'https://app.example.test@evil.test',
    'http://localhost:3000', 'javascript:alert(1)', 'other://kyc', '//evil.test'
  ])('refuses %s', (u) => {
    expect(() => assertAllowedRedirect(u, env)).toThrow();
  });
});

describe('small helpers', () => {
  it('redacts credentials in URLs', () => {
    expect(redactUrl('/cb?code=abc&page=2&state=xyz')).toBe('/cb?code=[redacted]&page=2&state=[redacted]');
  });
  it('bounds numbers', () => {
    expect(boundedInt(undefined, 7, 1, 90)).toBe(7);
    expect(boundedInt('30', 7, 1, 90)).toBe(30);
    for (const v of ['0', '91', '1.5', 'x', '-1']) expect(() => boundedInt(v, 7, 1, 90)).toThrow();
  });
  it('recognises one account however it is written', () => {
    const phone = (phoneNumber: string) => accountTracker({ body: { phoneNumber } });
    expect(phone('+919876543210')).toBe(phone('9876543210'));
    expect(accountTracker({ body: { email: ' A@x.test ' } })).toBe('email:a@x.test');
    expect(accountTracker({ ip: '1.2.3.4' })).toBe('ip:1.2.3.4');
  });
});
