import { randomUUID } from 'crypto';
import { Actor, createAd, startApp, TestApp } from './support/app';
import { AdSearchService } from '../src/modules/search/services/ad-search.service';

describe('Ad approval', () => {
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

  const submit = async (who: Actor, extra = {}) => {
    const category = await t.insert('ad_categories', { name: `Cat ${randomUUID()}` });
    const title = `Ad ${randomUUID()}`;
    const res = await t.call('POST', '/ads', who, {
      title, description: 'An ad', category_id: category.id, price: 10, price_unit: 'INR', door_number: '1',
      street_name: 'S', city: 'C', district: 'D', state: 'TN', postal_code: '600001', country: 'India',
      // Boosted, so that it would show up in every list
      is_boosted: true, boost_duration_days: 7, is_top_listing: true, top_listing_duration_days: 7, ...extra
    });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    return { id: res.body.data.id as string, title };
  };

  const LISTS = ['/ads/boosted', '/ads/top-listings', '/ads/enhanced', '/ads/my-favorities-ads', '/ads'];

  /** Every way another person could come across the ad. */
  const seenBy = async (who: Actor | null, ad: { id: string; title: string }) => {
    const where: string[] = [];
    for (const path of ['/home', ...(who ? [`/ads/${ad.id}`, ...LISTS] : [])]) {
      const res = await t.call('GET', path === '/home' ? '/home?ads_limit=20' : LISTS.includes(path) ? `${path}?limit=50` : path, who);
      expect([200, 404]).toContain(res.status); // a refused request proves nothing
      if (JSON.stringify(res.body).includes(ad.title)) where.push(path.replace(ad.id, ':id'));
    }
    return where.sort();
  };

  it('keeps a submission unpublished, whatever the request says', async () => {
    for (const who of [owner, admin]) {
      const ad = await submit(who, { is_published: true, approval_status: 'APPROVED', is_verified: true, approved_at: new Date() });
      expect(await t.row('ads', ad.id)).toMatchObject({
        approval_status: 'UNDER_REVIEW', is_published: false, is_verified: false, published_at: null, approved_at: null
      });
    }
  });

  it('hides it from everyone but the owner and admins until it is approved', async () => {
    const ad = await submit(owner, { is_published: true });
    const image = await t.insert('ad_images', { ad_id: ad.id, url: `https://cdn.example.test/${ad.id}.png` });
    await t.insert('favorites', { user_id: other.id, entity_type: 'ad', entity_id: ad.id });
    const images = async (who: Actor | null) =>
      JSON.stringify((await t.call('GET', `/ads/${ad.id}/images`, who).expect(200)).body).includes(image.id);

    for (const who of [null, other]) {
      expect(await seenBy(who, ad)).toEqual([]);
      expect(await images(who)).toBe(false);
    }
    await t.call('GET', `/ads/${ad.id}`, other).expect(404);
    const enquiry = { entity_type: 'ad', entity_id: ad.id, name: 'Bea', email: 'bea@example.test', message: 'Still available?' };
    await t.call('POST', '/user-interactions/enquiries', other, enquiry).expect(404);
    await t.call('POST', `/ad-reports/${ad.id}`, other, { report_type: 'FAKE_LISTING', description: 'x' }).expect(404);
    expect((await t.row('ads', ad.id)).contact_count).toBe(0);

    for (const who of [owner, admin]) {
      await t.call('GET', `/ads/${ad.id}`, who).expect(200);
      expect(await images(who)).toBe(true);
    }
    const mine = await t.call('GET', '/ads/my-ads', owner).expect(200);
    expect(JSON.stringify(mine.body)).toContain(ad.title);
    const queue = await t.call('GET', '/ads?approval_status=UNDER_REVIEW&limit=50', admin).expect(200);
    expect(JSON.stringify(queue.body)).toContain(ad.title);

    // ... and approval makes all of it public
    await t.call('PUT', `/ad-approvals/ad/${ad.id}/approve`, admin, {}).expect(200);
    expect(await seenBy(null, ad)).toEqual(['/home']);
    expect(await seenBy(other, ad)).toEqual([
      '/ads/:id', '/ads/boosted', '/ads/enhanced', '/ads/my-favorities-ads', '/ads/top-listings', '/home'
    ]);
    expect(await images(null)).toBe(true);
    await t.call('POST', '/user-interactions/enquiries', other, enquiry).expect(201);
    await t.call('POST', `/ad-reports/${ad.id}`, other, { report_type: 'FAKE_LISTING', description: 'x' }).expect(201);
    expect(await t.row('ads', ad.id)).toMatchObject({ approval_status: 'APPROVED', is_published: true });
    const [approval] = await t.db.query('select * from ad_approvals where ad_id = $1', [ad.id]);
    expect(approval).toMatchObject({ status: 'APPROVED', reviewed_by_id: admin.id });
  });

  it('lets only an admin approve, reject or request changes', async () => {
    const ad = await submit(owner);
    const body = { rejection_reason: 'x', changes_requested: 'x' };
    for (const [who, status] of [[null, 401], [owner, 403], [other, 403]] as const) {
      for (const action of ['approve', 'reject', 'request-changes']) {
        await t.call('PUT', `/ad-approvals/ad/${ad.id}/${action}`, who, body).expect(status);
      }
    }
    expect(await t.row('ads', ad.id)).toMatchObject({ approval_status: 'UNDER_REVIEW', is_published: false });
  });

  it('cannot be published around the approval', async () => {
    const ad = await submit(owner);
    const path = `/ads/${ad.id}`;
    const closed = async (status: string) => {
      for (const who of [owner, admin]) await t.call('POST', `${path}/publish`, who).expect(403);
      await t.call('GET', path, other).expect(404);
      expect(await t.row('ads', ad.id)).toMatchObject({ is_published: false, approval_status: status });
    };
    await closed('UNDER_REVIEW');
    for (const status of ['SOLD', 'AVAILABLE']) {
      await t.call('PATCH', path, owner, { is_published: true, approval_status: 'APPROVED', status }).expect(200);
      await closed('UNDER_REVIEW');
    }
    const review = (action: string, body: object) =>
      t.call('PUT', `/ad-approvals/ad/${ad.id}/${action}`, admin, body).expect(200);
    await review('request-changes', { changes_requested: 'Better title' }); // first review of a new ad
    await closed('CHANGES_REQUESTED');
    await review('reject', { rejection_reason: 'No' });
    await closed('REJECTED');
    // An approved ad can be taken down again
    await review('approve', {});
    await t.call('GET', path, other).expect(200);
    await review('request-changes', { changes_requested: 'Better title' });
    await closed('CHANGES_REQUESTED');
  });

  it('goes back to review when the owner edits it', async () => {
    const ad = await submit(owner);
    await t.call('PUT', `/ad-approvals/ad/${ad.id}/approve`, admin, {}).expect(200);
    await t.call('PATCH', `/ads/${ad.id}`, owner, { price: 1, is_published: true }).expect(200);
    await t.call('GET', `/ads/${ad.id}`, other).expect(404);
    await t.call('POST', `/ads/${ad.id}/publish`, owner).expect(403);
    expect((await t.row('ads', ad.id)).published_at).toBeNull();
  });

  it('still lets the owner of an approved ad pause and resume it', async () => {
    const ad = await submit(owner);
    const path = `/ads/${ad.id}`;
    await t.call('PUT', `/ad-approvals/ad/${ad.id}/approve`, admin, {}).expect(200);
    await t.call('POST', `${path}/unpublish`, owner).expect(201);
    await t.call('GET', path, other).expect(404);
    await t.call('POST', `${path}/publish`, owner).expect(201);
    await t.call('GET', path, other).expect(200);
  });

  it('hides ads that were published without approval in the past', async () => {
    const title = `Old ${randomUUID()}`;
    const { id } = await createAd(t, owner, { title, is_published: true, is_boosted: true, is_top_listing: true });
    expect(await seenBy(null, { id, title })).toEqual([]);
    expect(await seenBy(other, { id, title })).toEqual([]);
  });

  it('limits every Elasticsearch search to approved ads', () => {
    const search = t.app.get(AdSearchService, { strict: false }) as any;
    const { filter } = search.buildQuery({}).bool;
    expect(filter).toContainEqual({ term: { approval_status: 'APPROVED' } });
    expect(filter).toContainEqual({ term: { is_published: true } });
  });
});
