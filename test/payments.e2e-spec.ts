import { createHmac } from 'crypto';
import { Actor, startApp, TestApp } from './support/app';
import { UserWalletsService } from '../src/modules/payment/user-wallets/services/user-wallets.service';

describe('Payments and wallets', () => {
  let t: TestApp;
  let user: Actor;
  let other: Actor;
  let plan: any;
  let addon: any;

  beforeAll(async () => {
    t = await startApp();
    plan = await t.insert('subscription_plans', { name: 'Gold', price: 999, durationDays: 30 });
    addon = await t.insert('subscription_items', {
      name: `Addon ${Date.now()}`,
      type: 'FEATURE',
      valueType: 'BOOLEAN',
      basePrice: 200,
      isAddon: true
    });
  });
  beforeEach(async () => {
    user = await t.createUser();
    other = await t.createUser();
  });
  afterAll(() => t?.app.close());

  const newOrder = async (who = user) => {
    const res = await t.call('POST', `/users/${who.id}/subscribe/order`, who, {
      plan_id: plan.id
    });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const verify = (who: Actor, body: any) =>
    t.call('POST', `/users/${who.id}/subscribe/verify`, who, body);
  const count = async (sql: string, id: string) =>
    Number((await t.db.query(`select count(*) n from ${sql}`, [id]))[0].n);
  const subscriptions = (who: Actor) => count('user_subscriptions where user_id = $1', who.id);

  it('activates a paid subscription', async () => {
    const res = await verify(user, t.pay(await newOrder()));
    expect(res.status).toBeLessThan(300);
    expect(await subscriptions(user)).toBe(1);
  });

  it('rejects a forged signature', async () => {
    const paid = t.pay(await newOrder());
    await verify(user, { ...paid, razorpay_signature: 'f'.repeat(64) }).expect(401);
    expect(await subscriptions(user)).toBe(0);
  });

  it('rejects a validly signed payment that was never captured', async () => {
    await verify(user, t.pay(await newOrder(), 'failed')).expect(409);
    expect(await subscriptions(user)).toBe(0);
  });

  it("rejects another user's order and another user's path", async () => {
    const paid = t.pay(await newOrder(other));
    await verify(user, paid).expect(403);
    await t.call('POST', `/users/${other.id}/subscribe/verify`, user, paid).expect(403);
    expect(await subscriptions(user)).toBe(0);
  });

  it('rejects an order bought for a different purpose', async () => {
    const paid = t.pay(await newOrder());
    await t.call('POST', `/users/${user.id}/addons/verify`, user, paid).expect(400);
  });

  it('delivers once for parallel and repeated confirmations', async () => {
    const paid = t.pay(await newOrder());
    const codes = await Promise.all([1, 2, 3, 4].map(() => verify(user, paid).then((r) => r.status)));
    expect(codes.some((c) => c < 300)).toBe(true);
    expect((await verify(user, paid)).status).toBeLessThan(300);
    expect(await subscriptions(user)).toBe(1);
    expect(
      await count('payment_transactions where gateway_payment_id = $1', paid.razorpay_payment_id)
    ).toBe(1);
  });

  describe('webhook', () => {
    const send = (event: object, secret = process.env.RAZORPAY_WEBHOOK_SECRET!) => {
      const raw = JSON.stringify(event);
      return t
        .call('POST', '/payments/razorpay/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', createHmac('sha256', secret).update(raw).digest('hex'))
        .send(raw);
    };
    const captured = (p: any) => ({
      event: 'payment.captured',
      payload: { payment: { entity: { id: p.razorpay_payment_id, order_id: p.razorpay_order_id } } }
    });

    it('rejects a missing or wrong signature', async () => {
      const event = captured(t.pay(await newOrder()));
      await t.call('POST', '/payments/razorpay/webhook', null, event).expect(401);
      await send(event, 'wrong').expect(401);
      expect(await subscriptions(user)).toBe(0);
    });

    it('activates once, however often it is delivered', async () => {
      const paid = t.pay(await newOrder());
      await send(captured(paid)).expect(200);
      await send(captured(paid)).expect(200);
      expect((await verify(user, paid)).status).toBeLessThan(300);
      expect(await subscriptions(user)).toBe(1);
    });

    it('believes Razorpay, not the payload', async () => {
      const unpaid = t.pay(await newOrder(), 'failed');
      expect((await send(captured(unpaid))).status).toBeGreaterThanOrEqual(400);
      expect(await subscriptions(user)).toBe(0);
    });
  });

  describe('add-ons', () => {
    it('are not given away without a payment', async () => {
      await verify(user, t.pay(await newOrder()));
      const sub = (await t.db.query('select id from user_subscriptions where user_id = $1', [user.id]))[0];
      const buy = (transactionId?: string) =>
        t.call('POST', `/users/${user.id}/add-ons`, user, {
          userSubscription_id: sub.id,
          item_id: addon.id,
          paidAmount: 200,
          paymentStatus: 'paid',
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 1e9).toISOString(),
          transactionId
        });
      const purchased = () =>
        count('user_purchased_items where user_subscription_id = $1', sub.id);
      expect((await buy()).status).toBeGreaterThanOrEqual(400);
      expect((await buy('pay_invented')).status).toBeGreaterThanOrEqual(400);
      expect(await purchased()).toBe(0);

      const order = await t
        .call('POST', `/users/${user.id}/addons/order`, user, { item_id: addon.id, userSubscription_id: sub.id })
        .expect(201);
      const paid = t.pay((order.body.data.order ?? order.body.data).id);
      expect((await buy(paid.razorpay_payment_id)).status).toBeLessThan(300);
      expect((await buy(paid.razorpay_payment_id)).status).toBeLessThan(300);
      expect(await purchased()).toBe(1);
    });
  });

  describe('wallets', () => {
    it('are readable by their owner and admins only', async () => {
      const admin = await t.createUser(['ADMIN']);
      const path = `/user-wallets/users/${user.id}`;
      const own = await t.call('GET', path, user).expect(200);
      await t.call('GET', path, admin).expect(200);
      await t.call('GET', path, other).expect(403);
      await t.call('GET', `${path}/balance`, other).expect(403);
      await t.call('GET', `/wallet-transactions/wallet/${own.body.data.data.id}`, other).expect(403);
    });

    it('cannot be topped up by a user', async () => {
      const own = await t.call('GET', `/user-wallets/users/${user.id}`, user).expect(200);
      await t
        .call('PUT', `/user-wallets/users/${user.id}/balance`, user, { balance: 5000 })
        .expect(403);
      await t
        .call('POST', '/wallet-transactions/credit', user, {
          user_wallet_id: own.body.data.data.id,
          source: 'ADMIN_CREDIT',
          amount: 5000,
          balance_after: 5000
        })
        .expect(403);
      expect(Number((await t.row('user_wallets', own.body.data.data.id)).balance)).toBe(0);
    });

    it('cannot be overdrawn by parallel debits', async () => {
      const wallets = t.app.get(UserWalletsService, { strict: false });
      await wallets.incrementBalance(user.id, 250);
      const results = await Promise.all([1, 2, 3, 4, 5].map(() => wallets.tryDebit(user.id, 100)));
      expect(results.filter(Boolean)).toHaveLength(2);
      expect(Number(await wallets.getBalance(user.id))).toBe(50);
      await expect(wallets.incrementBalance(user.id, -10)).rejects.toThrow();
      await expect(wallets.decrementBalance(user.id, -10)).rejects.toThrow();
    });

    it('get the KYC discount back when the order cannot be created', async () => {
      const wallets = t.app.get(UserWalletsService, { strict: false });
      await wallets.incrementBalance(user.id, 100);
      await t.insert('kyc_verifications', {
        entityId: user.id, userId: user.id, entityType: 'USER',
        verificationType: 'AADHAAR', status: 'VERIFIED', completedAt: new Date()
      });
      await t.db.query('update users set "isKycVerified" = true where id = $1', [user.id]);
      const create = t.razorpay.createOrder as unknown as jest.Mock;
      create.mockRejectedValueOnce(new Error('gateway down'));
      const res = await t.call('POST', `/users/${user.id}/subscribe/order`, user, { plan_id: plan.id });
      expect(res.status).toBe(500);
      expect(Number(await wallets.getBalance(user.id))).toBe(100);
      const id = await newOrder();
      expect(t.orders.get(id).amount).toBe(89900);
      expect(Number(await wallets.getBalance(user.id))).toBe(0);
    });
  });

  it("rejects forged, foreign and mismatched KYC payments", async () => {
    // Only refusals: a success would call the KYC provider
    const kycOrder = async (who: Actor) => {
      const order: any = await t.razorpay.createOrder(10000, 'INR', 'kyc', {});
      const tax = { base_amount: 100, tax_percent: 0, tax_amount: 0, subtotal: 100, payable_amount: 100 };
      await t.insert('payment_orders', {
        order_number: order.id, user_id: who.id, gateway: 'RAZORPAY', gateway_order_id: order.id,
        channel: 'WEB', purpose: 'KYC', status: 'CREATED', ...tax
      });
      return order.id as string;
    };
    const verifyKyc = (body: any) => t.call('POST', '/kyc/verify-order', user, body);
    const own = t.pay(await kycOrder(user));
    await verifyKyc({ ...own, razorpay_signature: 'f'.repeat(64) }).expect(401);
    await verifyKyc(t.pay(await kycOrder(other))).expect(403);
    await verifyKyc(t.pay(await newOrder())).expect(400);
    expect(await count("payment_orders where user_id = $1 and purpose = 'KYC' and status = 'COMPLETED'", user.id)).toBe(0);
  });

  it("keeps another user's subscription out of reach", async () => {
    await verify(other, t.pay(await newOrder(other)));
    const [sub] = await t.db.query('select id from user_subscriptions where user_id = $1', [other.id]);
    for (const [method, path] of [
      ['GET', `/users/${other.id}/subscription`],
      ['GET', `/users/${other.id}/add-ons`],
      ['POST', `/users/${other.id}/subscription/${sub.id}/cancel`]
    ]) {
      await t.call(method, path, user, method === 'POST' ? {} : undefined).expect(403);
    }
    const mine = await t.call('POST', `/users/${user.id}/subscription/${sub.id}/cancel`, user, {});
    expect(mine.status).toBeGreaterThanOrEqual(400);
    expect((await t.row('user_subscriptions', sub.id)).isActive).toBe(true);
  });

  describe('upgrades', () => {
    const DAY = 86_400_000;
    let platinum: any;
    beforeAll(async () => {
      platinum = await t.insert('subscription_plans', { name: 'Platinum', price: 2999, durationDays: 30 });
    });
    const subscribe = (days: number, isActive: boolean) =>
      t.insert('user_subscriptions', {
        user_id: user.id, plan_id: plan.id, paidAmount: 999, isActive,
        status: isActive ? 'active' : 'downgraded_immediate', paymentStatus: 'paid',
        startDate: new Date(), endDate: new Date(Date.now() + days * DAY)
      });
    const upgradeOrder = async (subscriptionId: number) => {
      const res = await t.call('POST', `/users/${user.id}/subscription/${subscriptionId}/upgrade/order`, user, {
        newPlanId: platinum.id
      });
      expect(res.status).toBe(201);
      return res.body.data;
    };
    const active = () =>
      t.db.query('select * from user_subscriptions where user_id = $1 and "isActive"', [user.id]);

    it('charge for the remaining days and replace the plan', async () => {
      const sub = await subscribe(30, true);
      const order = await upgradeOrder(sub.id);
      expect(order.amount).toBe(200000); // (2999 - 999) for the full 30 days
      expect((await verify(user, t.pay(order.id))).status).toBeLessThan(300);
      const now = await active();
      expect(now).toHaveLength(1);
      expect(now[0].plan_id).toBe(platinum.id);
    });

    it('cannot be priced from an old subscription', async () => {
      const old = await subscribe(1, false);
      await subscribe(30, true);
      expect((await upgradeOrder(old.id)).amount).toBe(200000);
    });

    it('apply only to the subscription they were priced for', async () => {
      const short = await subscribe(1, true);
      const cheap = await upgradeOrder(short.id);
      await t.db.query('update user_subscriptions set "isActive" = false where id = $1', [short.id]);
      const long = await subscribe(30, true);
      await verify(user, t.pay(cheap.id)).expect(400);
      const now = await active();
      expect(now.map((s: any) => s.id)).toEqual([long.id]);
    });
  });

  it('keeps payment history private', async () => {
    const paid = t.pay(await newOrder());
    await verify(user, paid);
    const [tx] = await t.db.query('select id from payment_transactions where gateway_payment_id = $1', [
      paid.razorpay_payment_id
    ]);
    const res = await t.call('GET', `/payment-transactions/transactions/${tx.id}/invoice`, other);
    expect([403, 404]).toContain(res.status);
    const list = await t.call('GET', '/payment-transactions/transactions', other);
    expect(JSON.stringify(list.body)).not.toContain(tx.id);
  });
});
