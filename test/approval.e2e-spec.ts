import { randomUUID } from 'crypto';
import { Actor, createProperty, startApp, TestApp } from './support/app';
import { PropertySearchService } from '../src/modules/search/services/property-search.service';

describe('Property approval', () => {
  let t: TestApp;
  let owner: Actor;
  let other: Actor;
  let admin: Actor;

  beforeAll(async () => {
    t = await startApp();
    [owner, other, admin] = [
      await t.createUser(['BUYER']),
      await t.createUser(['AGENT']),
      await t.createUser(['ADMIN'])
    ];
  });
  afterAll(() => t?.app.close());

  const submit = async (who: Actor, extra = {}) => {
    const category = await t.insert('property_categories', { name: `Cat ${randomUUID()}` });
    const title = `Home ${randomUUID()}`;
    const res = await t.call('POST', '/properties', who, {
      title, description: 'A home', property_category_id: category.id, price: 1000, property_size: 10,
      listing_type: 'SALE', status: 'AVAILABLE', door_number: '1', street_name: 'S', address_line: 'A',
      city: `City ${title}`, district: `District ${title}`, state: 'TN', postal_code: '600001',
      country: 'India', latitude: 11, longitude: 78, contact_name: 'Olivia', contact_phone: '9876501234', features: [], ...extra
    });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    return { id: res.body.data.id as string, title };
  };

  /** Every way another person could come across the listing. */
  const seenBy = async (who: Actor | null, p: { id: string; title: string }) => {
    const where: string[] = [];
    const look = async (method: string, path: string, body?: any) => {
      const res = await t.call(method, path, who, body);
      expect([200, 201, 404]).toContain(res.status); // a refused request proves nothing
      if (JSON.stringify(res.body).includes(p.title)) where.push(path.split('?')[0].replace(p.id, ':id'));
    };
    const q = encodeURIComponent(p.title);
    await look('GET', `/properties/${p.id}`);
    await look('GET', `/properties/search/find-property/${p.id}`);
    await look('GET', '/properties/search/list?limit=50');
    await look('POST', '/properties/search', { city: p.title, limit: 50 });
    await look('POST', '/properties/search', { city: p.title, limit: 50, published: false });
    await look('GET', `/properties/search/suggestions?q=${q}`);
    await look('GET', '/properties/search/nearby?lat=11&lng=78');
    await look('GET', '/home?properties_limit=20');
    if (who) {
      await look('GET', '/properties?limit=50');
      await look('GET', '/properties/favorites?limit=50');
    }
    return where;
  };

  it('keeps a submission unpublished, whatever the request says', async () => {
    const p = await submit(owner, {
      is_published: true, approval_status: 'APPROVED', is_verified: true, approved_at: new Date()
    });
    expect(await t.row('properties', p.id)).toMatchObject({
      approval_status: 'UNDER_REVIEW', is_published: false, is_verified: false, published_at: null, approved_at: null
    });
  });

  it('hides it from everyone but the owner and admins until it is approved', async () => {
    const p = await submit(owner, { is_published: true });
    await t.insert('property_media', { property_id: p.id, media_type: 'IMAGE', url: `https://cdn.example.test/${p.id}.png` });
    // Someone who knows the id has it among their favourites
    await t.insert('favorites', { user_id: other.id, entity_type: 'property', entity_id: p.id });

    for (const who of [null, other]) {
      expect(await seenBy(who, p)).toEqual([]);
      await t.call('GET', `/properties/${p.id}`, who).expect(404);
      const media = await t.call('GET', `/property-media/${p.id}`, who).expect(200);
      expect(JSON.stringify(media.body)).not.toContain(p.id);
    }
    const enquiry = { entity_type: 'property', entity_id: p.id, name: 'Bea', email: 'bea@example.test', message: 'Is it still available?', phone: '9123400000' };
    await t.call('POST', '/user-interactions/enquiries', other, enquiry).expect(404);
    await t.call('POST', `/property-reports/${p.id}`, other, { report_type: 'FRAUD', description: 'x' }).expect(404);

    for (const who of [owner, admin]) {
      await t.call('GET', `/properties/${p.id}`, who).expect(200);
      const media = await t.call('GET', `/property-media/${p.id}`, who).expect(200);
      expect(JSON.stringify(media.body)).toContain(p.id);
    }
    const mine = await t.call('GET', '/properties/my-properties', owner).expect(200);
    expect(JSON.stringify(mine.body)).toContain(p.title);

    // ... and approval makes all of it public
    await t.call('PUT', `/property-approvals/property/${p.id}/approve`, admin, {}).expect(200);
    expect((await seenBy(null, p)).sort()).toEqual([
      '/home',
      '/properties/:id',
      '/properties/search',
      '/properties/search',
      '/properties/search/find-property/:id',
      '/properties/search/list',
      '/properties/search/nearby',
      '/properties/search/suggestions'
    ]);
    expect(await seenBy(other, p)).toContain('/properties/favorites');
    await t.call('POST', '/user-interactions/enquiries', other, enquiry).expect(201);
    const row = await t.row('properties', p.id);
    expect(row).toMatchObject({ approval_status: 'APPROVED', is_published: true });
    expect(row.published_at).not.toBeNull();
    const [approval] = await t.db.query('select * from property_approvals where property_id = $1', [p.id]);
    expect(approval).toMatchObject({ status: 'APPROVED', reviewer_id: admin.id });
  });

  it('lets only an admin approve or reject', async () => {
    const p = await submit(owner);
    for (const [who, status] of [[null, 401], [owner, 403], [other, 403]] as const) {
      for (const action of ['approve', 'reject', 'request-changes']) {
        await t
          .call('PUT', `/property-approvals/property/${p.id}/${action}`, who, {
            reviewer_id: admin.id, rejection_reason: 'x', required_changes: 'x'
          })
          .expect(status);
      }
    }
    expect(await t.row('properties', p.id)).toMatchObject({ approval_status: 'UNDER_REVIEW', is_published: false });
  });

  it('cannot be published around the approval', async () => {
    const p = await submit(owner);
    const path = `/properties/${p.id}`;
    const closed = async () => {
      for (const who of [owner, admin]) await t.call('POST', `${path}/publish`, who).expect(403);
      await t.call('GET', path).expect(404);
      expect((await t.row('properties', p.id)).is_published).toBe(false);
    };
    await closed();
    await t.call('PATCH', path, owner, { is_published: true, property_size: 10 }).expect(200);
    await closed();
    for (const status of ['SOLD', 'AVAILABLE']) {
      await t.call('PATCH', `${path}/status`, owner, { status }).expect(200);
      await closed();
    }
    await t.call('PUT', `/property-approvals/property/${p.id}/reject`, admin, { rejection_reason: 'No' }).expect(200);
    await closed();
  });

  it('goes back to review when the owner edits it', async () => {
    const p = await submit(owner);
    await t.call('PUT', `/property-approvals/property/${p.id}/approve`, admin, {}).expect(200);
    await t.call('GET', `/properties/${p.id}`).expect(200);
    await t.call('PATCH', `/properties/${p.id}`, owner, { price: 1, property_size: 10, is_published: true }).expect(200);
    await t.call('GET', `/properties/${p.id}`).expect(404);
    await t.call('POST', `/properties/${p.id}/publish`, owner).expect(403);
  });

  it('still lets the owner of an approved listing pause it and mark it as sold', async () => {
    const p = await createProperty(t, owner);
    const path = `/properties/${p.id}`;
    await t.call('POST', `${path}/unpublish`, owner).expect(201);
    await t.call('GET', path).expect(404);
    await t.call('POST', `${path}/publish`, owner).expect(201);
    await t.call('GET', path).expect(200);
    await t.call('PATCH', `${path}/status`, owner, { status: 'SOLD' }).expect(200);
    await t.call('GET', path).expect(200); // the page of a sold listing stays reachable
    await t.call('PATCH', `${path}/status`, owner, { status: 'WITHDRAWN' }).expect(200);
    await t.call('GET', path).expect(404);
  });

  it('hides listings that were published without approval in the past', async () => {
    const p = await createProperty(t, owner, { title: `Old ${randomUUID()}`, approval_status: 'UNDER_REVIEW', is_published: true, latitude: 11, longitude: 78 });
    expect(await seenBy(null, p)).toEqual([]);
  });

  it('publishes what an admin posts right away, as before', async () => {
    const p = await submit(admin);
    expect(await t.row('properties', p.id)).toMatchObject({ approval_status: 'APPROVED', is_published: true });
  });

  it('limits every Elasticsearch search to approved listings', () => {
    const search = t.app.get(PropertySearchService, { strict: false }) as any;
    for (const is_verified of [undefined, true, false]) {
      const query = JSON.stringify(search.buildQuery({ is_verified }));
      const { filter } = JSON.parse(query).bool;
      expect(filter).toContainEqual({ term: { approval_status: 'APPROVED' } });
      expect(filter).toContainEqual({ term: { is_published: true } });
    }
  });
});
