import { randomInt, randomUUID } from 'crypto';
import { Actor, createProperty, startApp, TestApp } from './support/app';
import { routes } from './support/routes';
import { PropertySearchService } from '../src/modules/search/services/property-search.service';

describe("Property owners' phone numbers", () => {
  let t: TestApp;
  let owner: Actor;
  let buyer: Actor;
  let agent: Actor;

  beforeAll(async () => {
    t = await startApp();
    [owner, buyer, agent] = [
      await t.createUser(['AGENT']),
      await t.createUser(['BUYER']),
      await t.createUser(['AGENT'])
    ];
  });
  afterAll(() => t?.app.close());

  const listing = async () => {
    const phone = `9${randomInt(1e8, 1e9)}`;
    const title = `Home ${randomUUID()}`;
    const p = await createProperty(t, owner, { title, contact_phone: phone, latitude: 11, longitude: 78 });
    return { id: p.id as string, title, phone };
  };
  const enquiry = (id: string, extra = {}) => ({
    entity_type: 'property', entity_id: id, name: 'Bea', email: 'bea@example.test', message: 'Is it available?', ...extra
  });
  const get = async (path: string, who: Actor | null) => JSON.stringify((await t.call('GET', path, who).expect(200)).body);

  it('are returned by no GET route to visitors or other users', async () => {
    const p = await listing();
    for (const who of [buyer, agent]) {
      await t.insert('favorites', { user_id: who.id, entity_type: 'property', entity_id: p.id });
    }
    const paths = routes(t, p.id)
      .filter((r) => r.method === 'GET' && !r.key.endsWith('/stream')) // stays open, own notifications only
      .map((r) => r.url);
    expect(paths.length).toBeGreaterThan(80);
    paths.push('/home?properties_limit=20', '/properties/search/nearby?lat=11&lng=78', '/properties/search/list?limit=50');

    const leaks: string[] = [];
    const shown = new Set<string>();
    for (const url of paths) {
      for (const who of [null, buyer, agent]) {
        const body = JSON.stringify((await t.call('GET', url, who)).body ?? '');
        if (body.includes(p.title)) shown.add(url.split('?')[0].replace(p.id, ':id'));
        if (body.includes(p.phone) || body.includes(owner.user.phoneNumber)) leaks.push(url);
      }
    }
    expect(leaks).toEqual([]);
    // The scan did come across the listing, so it proves something
    expect([...shown]).toEqual(expect.arrayContaining([
      '/home', '/properties/:id', '/properties/favorites', '/properties/search/list',
      '/properties/search/nearby', '/properties/search/find-property/:id'
    ]));
    const search = await t.call('POST', '/properties/search', null, { limit: 50 });
    expect(JSON.stringify(search.body)).toContain(p.title);
    expect(JSON.stringify(search.body)).not.toContain(p.phone);
  });

  it('are masked on the home page without changing the rest of the listing', async () => {
    const p = await listing();
    const res = await t.call('GET', '/home?properties_limit=20').expect(200);
    const card = res.body.data.featuredProperties.data.find((x: any) => x.id === p.id);
    expect(card).toMatchObject({ title: p.title, contact_phone: `${p.phone.slice(0, 2)}xxxxxxxx`, contact_name: 'olxxxxxxxx', contact_email: 'olxxxxxxxx' });
    expect(card.property_category_name).toBeTruthy();
    expect(card.media).toEqual([]);
  });

  it('are shown to a buyer once their enquiry is accepted, and only to that buyer', async () => {
    const [p, second] = [await listing(), await listing()];
    const path = `/properties/${p.id}`;

    // Enquiries that fail unlock nothing
    await t.call('POST', '/user-interactions/enquiries', null, enquiry(p.id)).expect(401);
    await t.call('POST', '/user-interactions/enquiries', buyer, enquiry(p.id, { email: 'nope' })).expect(400);
    await t.call('POST', '/user-interactions/enquiries', buyer, enquiry(randomUUID())).expect(404);
    expect(await get(path, buyer)).not.toContain(p.phone);

    // The sender is whoever is signed in, not whoever the request names
    await t.call('POST', '/user-interactions/enquiries', buyer, enquiry(p.id, { user_id: agent.id })).expect(201);
    expect(await get(path, buyer)).toContain(p.phone);
    for (const who of [null, agent]) expect(await get(path, who)).not.toContain(p.phone);
    expect(await get(`/properties/${second.id}`, buyer)).not.toContain(second.phone);
  });

  it('stay visible to the owner and to admins', async () => {
    const p = await listing();
    for (const who of [owner, await t.createUser(['ADMIN'])]) {
      expect(await get(`/properties/${p.id}`, who)).toContain(p.phone);
    }
  });

  it('are masked in Elasticsearch results too', () => {
    const search = t.app.get(PropertySearchService, { strict: false }) as any;
    const hit = { _id: '1', _score: 1, _source: { id: '1', contact_phone: '9876501234', contact_name: 'Olivia' } };
    expect(JSON.stringify(search.transformToApiFormat(hit))).not.toMatch(/9876501234|Olivia/);
  });
});
