import { randomUUID } from 'crypto';
import { Actor, createAd, createProperty, PNG, startApp, TestApp } from './support/app';

describe('Ownership and data exposure', () => {
  let t: TestApp;
  let owner: Actor;
  let other: Actor;
  let admin: Actor;

  beforeAll(async () => {
    t = await startApp();
    [owner, other, admin] = [
      await t.createUser(['AGENT']),
      await t.createUser(['AGENT']),
      await t.createUser(['ADMIN'])
    ];
  });
  afterAll(() => t?.app.close());

  /** Runs each request as `who` and returns those that were not refused. */
  const allowed = async (who: Actor, requests: [string, string, any?][]) => {
    const open: string[] = [];
    for (const [method, path, body] of requests) {
      const res = await t.call(method, path, who, body);
      if (res.status !== 403) open.push(`${method} ${path} -> ${res.status}`);
    }
    return open;
  };

  describe('properties', () => {
    it("cannot be changed by someone who doesn't own them", async () => {
      const p = await createProperty(t, owner);
      const path = `/properties/${p.id}`;
      expect(
        await allowed(other, [
          ['PATCH', path, { title: 'Hijacked', property_size: 10 }],
          ['DELETE', path],
          ['POST', `${path}/publish`],
          ['POST', `${path}/unpublish`],
          ['PUT', `${path}/features`, []],
          ['POST', `${path}/boost`],
          ['POST', `${path}/top-listing`],
          ['DELETE', `${path}/boost`],
          ['DELETE', `${path}/top-listing`],
          ['PATCH', `${path}/status`, { status: 'SOLD' }]
        ])
      ).toEqual([]);
      expect(await t.row('properties', p.id)).toEqual(p);
    });

    it('can be changed by their owner and by an admin', async () => {
      const p = await createProperty(t, owner);
      for (const who of [owner, admin]) {
        const title = `Title ${randomUUID()}`;
        const res = await t.call('PATCH', `/properties/${p.id}`, who, { title, property_size: 10 });
        expect(res.status).toBe(200);
        expect((await t.row('properties', p.id)).title).toBe(title);
      }
    });

    it('ignore fields that only staff may set', async () => {
      const p = await createProperty(t, owner, { approval_status: 'PENDING' });
      await t
        .call('PATCH', `/properties/${p.id}`, owner, {
          title: 'New title',
          property_size: 10,
          owner_id: other.id,
          approval_status: 'APPROVED',
          is_verified: true,
          is_premium: true,
          view_count: 9999
        })
        .expect(200);
      const row = await t.row('properties', p.id);
      expect(row).toMatchObject({ owner_id: owner.id, title: 'New title', is_verified: false, is_premium: false });
      expect(row.approval_status).not.toBe('APPROVED');
      expect(row.view_count).toBeLessThan(9999);
    });

    it('show contact details to the owner but not to visitors', async () => {
      const p = await createProperty(t, owner);
      const secret = /9876501234|olivia\.owner@/;
      for (const who of [null, other]) {
        const res = await t.call('GET', `/properties/${p.id}`, who).expect(200);
        expect(JSON.stringify(res.body)).not.toMatch(secret);
      }
      const own = await t.call('GET', `/properties/${p.id}`, owner).expect(200);
      expect(JSON.stringify(own.body)).toMatch(secret);
      for (const path of ['/properties/search/list', '/properties?limit=50']) {
        const list = await t.call('GET', path, other).expect(200);
        expect(JSON.stringify(list.body)).not.toMatch(secret);
      }
    });

    it('keep the real contact details when edited', async () => {
      const p = await createProperty(t, owner);
      await t.call('PATCH', `/properties/${p.id}`, owner, { title: 'Edited', property_size: 10 }).expect(200);
      expect(await t.row('properties', p.id)).toMatchObject({
        contact_name: 'Olivia Owner',
        contact_phone: '9876501234',
        contact_email: 'olivia.owner@example.test'
      });
    });

    it('accept only sane boost durations', async () => {
      const p = await createProperty(t, owner);
      for (const days of ['-5', '0', '100000', 'abc']) {
        const res = await t.call('POST', `/properties/${p.id}/boost?duration=${days}&duration_days=${days}&days=${days}`, owner);
        expect(res.status).toBe(400);
      }
    });
  });

  describe('ads', () => {
    it("cannot be changed by someone who doesn't own them", async () => {
      const ad = await createAd(t, owner);
      const path = `/ads/${ad.id}`;
      const image = await t.insert('ad_images', { ad_id: ad.id, url: 'https://cdn.example.test/a.png' });
      expect(
        await allowed(other, [
          ['PATCH', path, { title: 'Hijacked' }],
          ['DELETE', path],
          ['POST', `${path}/publish`],
          ['POST', `${path}/unpublish`],
          ['POST', `${path}/boost`],
          ['POST', `${path}/make-top-listing`],
          ['DELETE', `${path}/boost`],
          ['DELETE', `${path}/top-listing`],
          ['PATCH', `${path}/images/${image.id}`, { title: 'x' }],
          ['DELETE', `${path}/images/${image.id}`],
          ['POST', `${path}/images/${image.id}/set-primary`]
        ])
      ).toEqual([]);
      expect(await t.row('ads', ad.id)).toEqual(ad);
      expect(await t.row('ad_images', image.id)).toEqual(image);
    });

    it('do not accept an image that belongs to another ad', async () => {
      const [mine, theirs] = [await createAd(t, other), await createAd(t, owner)];
      const image = await t.insert('ad_images', { ad_id: theirs.id, url: 'https://cdn.example.test/a.png' });
      const res = await t.call('DELETE', `/ads/${mine.id}/images/${image.id}`, other);
      expect(res.status).toBe(404);
      expect(await t.row('ad_images', image.id)).toBeDefined();
    });

    it('can be changed by their owner', async () => {
      const ad = await createAd(t, owner);
      const res = await t.call('PATCH', `/ads/${ad.id}`, owner, { title: 'Mine' });
      expect(res.status).toBe(200);
      expect((await t.row('ads', ad.id)).title).toBe('Mine');
    });
  });

  describe('uploads', () => {
    const upload = (path: string, who: Actor | null, file: Buffer, name: string, type: string, field = 'files') =>
      t.call('POST', path, who).attach(field, file, { filename: name, contentType: type });
    beforeEach(() => t.s3.upload.mockClear());

    it('are refused for visitors and for listings of others', async () => {
      const p = await createProperty(t, owner);
      const ad = await createAd(t, owner);
      for (const path of [`/property-media/${p.id}/upload`, `/ads/${ad.id}/images`]) {
        expect((await upload(path, null, PNG, 'a.png', 'image/png')).status).toBe(401);
        expect((await upload(path, other, PNG, 'a.png', 'image/png')).status).toBe(403);
      }
      expect(t.s3.upload).not.toHaveBeenCalled();
    });

    it('store an image under a generated name with the detected type', async () => {
      const p = await createProperty(t, owner);
      const res = await upload(`/property-media/${p.id}/upload`, owner, PNG, '../../x y.png', 'image/png');
      expect(res.status).toBe(201);
      const { key, contentType } = t.s3.upload.mock.calls[0][0];
      expect(contentType).toBe('image/png');
      expect(key).toMatch(/[0-9a-f-]{36}\.png$/);
      expect(key).not.toContain('..');
    });

    it('reject active content, whatever it claims to be', async () => {
      const p = await createProperty(t, owner);
      const html = Buffer.from('<html><script>alert(1)</script></html>');
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
      const cases: [Buffer, string, string][] = [
        [html, 'a.png', 'image/png'],
        [svg, 'a.svg', 'image/svg+xml'],
        [PNG, 'a.html', 'image/png'],
        [PNG, 'a.png', 'text/html']
      ];
      for (const [file, name, type] of cases) {
        for (const [path, field] of [
          [`/property-media/${p.id}/upload`, 'files'],
          ['/profile/picture', 'file']
        ]) {
          expect((await upload(path, owner, file, name, type, field)).status).toBe(400);
        }
      }
      expect(t.s3.upload).not.toHaveBeenCalled();
    });

    it('reject oversized files', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]);
      const res = await upload('/profile/picture', owner, big, 'a.png', 'image/png', 'file');
      expect([400, 413]).toContain(res.status);
      expect(t.s3.upload).not.toHaveBeenCalled();
    });

    it("reject links and deletions on someone else's listing, and script links on one's own", async () => {
      const p = await createProperty(t, owner);
      const media = await t.insert('property_media', {
        property_id: p.id, media_type: 'IMAGE', url: 'https://cdn.example.test/a.png'
      });
      const item = (url: string) => [{ media_type: 'IMAGE', url }];
      const path = `/property-media/${p.id}`;
      expect(
        await allowed(other, [
          ['POST', path, item('https://cdn.example.test/b.png')],
          ['PATCH', path, { removed: [media.id] }],
          ['DELETE', `${path}/${media.id}`]
        ])
      ).toEqual([]);
      expect(await t.row('property_media', media.id)).toBeDefined();
      for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd']) {
        await t.call('POST', path, owner, item(url)).expect(400);
      }
      await t.call('DELETE', `${path}/${media.id}`, owner).expect(200);
      expect(await t.row('property_media', media.id)).toBeUndefined();
    });
  });

  describe('enquiries, reports and reviews', () => {
    it('show an enquiry only to the people involved', async () => {
      const p = await createProperty(t, owner);
      const buyer = await t.createUser();
      const e = await t.insert('enquiries', {
        user_id: buyer.id, entity_type: 'property', entity_id: p.id,
        name: 'Bea Buyer', email: 'bea@example.test', phone: '9123400000', message: 'Hello', status: 'new'
      });
      const path = `/user-interactions/enquiries/${e.id}`;
      expect(await allowed(other, [['GET', path], ['PATCH', `${path}/status`, { status: 'closed' }]])).toEqual([]);
      await t.call('GET', path, buyer).expect(200);
      const seen = await t.call('GET', path, owner).expect(200);
      expect(JSON.stringify(seen.body)).toContain('bea@example.test');
      expect(JSON.stringify(seen.body)).not.toMatch(/\$2[aby]\$|referralCode|googleId/);
      const all = await t.call('GET', '/user-interactions/enquiries', other);
      expect(JSON.stringify(all.body)).not.toContain('bea@example.test');
    });

    it('hide who reported a listing and leave decisions to admins', async () => {
      const p = await createProperty(t, owner);
      const res = await t.call('POST', `/property-reports/${p.id}`, other, {
        report_type: 'FRAUD', description: 'Looks fake', reporter_id: admin.id
      });
      expect(res.status).toBe(201);
      const [report] = await t.db.query('select * from property_reports where property_id = $1', [p.id]);
      expect(report.reporter_id).toBe(other.id); // not the id in the body

      const path = `/property-reports/${report.id}`;
      const stranger = await t.createUser();
      expect(
        await allowed(stranger, [['GET', path], ['PUT', `${path}/resolve`, {}], ['PUT', `${path}/dismiss`, {}]])
      ).toEqual([]);
      expect(await allowed(owner, [['PUT', `${path}/dismiss`, {}]])).toEqual([]);
      for (const url of [path, `/property-reports/by-property/${p.id}`, `/properties/${p.id}`]) {
        const seen = await t.call('GET', url, owner);
        expect(seen.status).toBe(200);
        expect(JSON.stringify(seen.body)).not.toContain(other.id);
      }
      const staff = await t.call('GET', path, admin).expect(200);
      expect(JSON.stringify(staff.body)).toContain(other.id);
    });

    it('apply the same rules to ad reports', async () => {
      const ad = await createAd(t, owner, { approval_status: 'APPROVED', is_published: true });
      const res = await t.call('POST', `/ad-reports/${ad.id}`, other, { report_type: 'FRAUD', description: 'Fake' });
      expect(res.status).toBe(201);
      const [report] = await t.db.query('select * from ad_reports where ad_id = $1', [ad.id]);
      const path = `/ad-reports/${report.id}`;
      const stranger = await t.createUser();
      expect(await allowed(stranger, [['GET', path], ['PUT', `${path}/resolve`, {}]])).toEqual([]);
      expect(await allowed(owner, [['PUT', `${path}/dismiss`, {}]])).toEqual([]);
      const seen = await t.call('GET', path, owner).expect(200);
      expect(JSON.stringify(seen.body)).not.toContain(other.id);
    });

    it('show the approval history to the owner, not to others', async () => {
      const [p, ad] = [await createProperty(t, owner), await createAd(t, owner)];
      await t.insert('property_approvals', { property_id: p.id, status: 'PENDING' });
      await t.insert('ad_approvals', { ad_id: ad.id, status: 'PENDING' });
      for (const path of [`/property-approvals/by-property/${p.id}`, `/ad-approvals/by-ad/${ad.id}`]) {
        await t.call('GET', path, other).expect(403);
        await t.call('GET', path, owner).expect(200);
      }
    });

    it("cannot edit or delete someone else's review", async () => {
      const review = await t.insert('reviews', { user_id: owner.id, rating: 5, comment: 'Good' });
      expect(
        await allowed(other, [['PATCH', `/reviews/${review.id}`, { comment: 'Bad' }], ['DELETE', `/reviews/${review.id}`]])
      ).toEqual([]);
      const list = await t.call('GET', '/reviews').expect(200);
      expect(JSON.stringify(list.body)).not.toContain(owner.user.email);
    });
  });

  describe('company profiles', () => {
    const company = {
      companyName: 'Test Realty', door_number: '1', street_name: 'Test Street',
      city: 'Test City', district: 'Test District', state: 'Test State', postal_code: '600001', country: 'India'
    };
    it('belong to their user and cannot verify themselves', async () => {
      await t.call('POST', '/agent-company-profiles', other, { ...company, userId: owner.id }).expect(403);
      const res = await t.call('POST', '/agent-company-profiles', owner, {
        ...company, userId: owner.id, isVerified: true
      });
      expect(res.status).toBe(201);
      const [row] = await t.db.query('select * from agent_company_profiles where "userId" = $1', [owner.id]);
      expect(row.isVerified).toBe(false);
      const path = `/agent-company-profiles/${row.id}`;
      expect(await allowed(other, [['PATCH', path, { companyName: 'Hijacked' }], ['DELETE', path]])).toEqual([]);
      await t.call('PATCH', path, owner, { companyName: 'Renamed', isVerified: true, userId: other.id }).expect(200);
      expect((await t.db.query('select * from agent_company_profiles where id = $1', [row.id]))[0]).toMatchObject({
        companyName: 'Renamed', isVerified: false, userId: owner.id
      });
    });
  });

  describe('KYC', () => {
    it('keeps verifications private and strips provider secrets', async () => {
      const k = await t.insert('kyc_verifications', {
        entityId: owner.id, userId: owner.id, entityType: 'USER', verificationType: 'AADHAAR',
        status: 'VERIFIED', surepassToken: 'provider-token-value', rawDownloadResponse: JSON.stringify({ x: 'raw-kyc-data' })
      });
      const res = await t.call('GET', `/kyc/verifications/${k.id}`, other);
      expect([403, 404]).toContain(res.status);
      for (const [path, who] of [[`/kyc/verifications/${k.id}`, owner], [`/kyc/admin/verifications/${k.id}`, admin]] as const) {
        const seen = await t.call('GET', path, who).expect(200);
        expect(JSON.stringify(seen.body)).not.toMatch(/provider-token-value|raw-kyc-data/);
      }
    });

    it('refuses foreign redirects and foreign companies', async () => {
      await t.call('POST', '/kyc/initiate', owner, { redirectUrl: 'https://evil.test/x' }).expect(400);
      const c = await t.insert('agent_company_profiles', {
        companyName: 'Theirs', userId: owner.id, door_number: '1', street_name: 'S'
      });
      await t
        .call('POST', '/kyc/initiate', other, {
          entityType: 'COMPANY', companyId: c.id, redirectUrl: 'https://app.example.test/kyc'
        })
        .expect(403);
    });
  });

  it('never returns password hashes', async () => {
    for (const [path, who] of [
      ['/profile', owner], ['/profile/users', admin], ['/profile/referral', owner], ['/dashboard', owner]
    ] as const) {
      const res = await t.call('GET', path, who);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(/\$2[aby]\$|"password"|refreshTokenHash/);
    }
  });

  it('un-verifies an email address when it changes', async () => {
    const u = await t.createUser(['BUYER'], { isEmailVerified: true });
    const res = await t.call('PATCH', '/profile', u, {
      email: `${randomUUID().slice(0, 8)}@example.test`, roles: ['ADMIN'], isKycVerified: true
    });
    expect(res.status).toBe(200);
    const row = await t.row('users', u.id);
    expect(row).toMatchObject({ isEmailVerified: false, isKycVerified: false });
    expect(String(row.roles)).not.toContain('ADMIN');
  });
});
