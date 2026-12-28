import { startApp, TestApp } from './support/app';

describe('HTTP hardening', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t?.app.close());

  it('serves the health check', async () => {
    await t.call('GET', '/health').expect(200);
  });

  it('sends security headers and hides the framework', async () => {
    const res = await t.call('GET', '/health');
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows only configured origins', async () => {
    for (const origin of ['https://app.example.test', 'https://admin.example.test']) {
      const ok = await t.call('GET', '/health').set('Origin', origin);
      expect(ok.headers['access-control-allow-origin']).toBe(origin);
    }
    for (const origin of ['https://evil.test', 'https://app.example.test.evil.test', 'null']) {
      const bad = await t.call('GET', '/health').set('Origin', origin);
      expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('does not leak stack traces or query secrets in errors', async () => {
    const res = await t.call('GET', '/no-such-route?token=super-secret');
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toMatch(/super-secret|node_modules|stack/);
  });

  it('limits bursts from one client', async () => {
    const codes = await Promise.all(
      Array.from({ length: 12 }, () =>
        t.call('GET', '/public/plans').set('X-Forwarded-For', '10.9.9.9').then((r) => r.status)
      )
    );
    expect(codes).toContain(200);
    expect(codes).toContain(429);
  });

  it('limits password guesses per account even when the IP changes', async () => {
    const victim = await t.createUser();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await t.call('POST', '/login', null, {
        email: victim.user.email,
        password: `wrong-${i}-password`
      });
      codes.push(r.status);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });
});
