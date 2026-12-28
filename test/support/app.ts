import 'reflect-metadata';
import { createHmac, randomInt, randomUUID } from 'crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as bcrypt from 'bcrypt';
import { Client } from 'pg';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { LoginService } from '../../src/modules/auth/login/services/login.service';
import { RazorpayService } from '../../src/modules/shared/services/payment/razorpay.service';
import { S3StorageService } from '../../src/modules/shared/storage/s3-storage.service';
import { User } from '../../src/modules/users/entities/user.entity';

export const PASSWORD = 'Correct-horse-1';

async function ensureDatabase() {
  const name = process.env.DB_NAME!;
  const client = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: 'postgres'
  });
  await client.connect();
  const { rowCount } = await client.query(
    'select 1 from pg_database where datname = $1',
    [name]
  );
  if (!rowCount) await client.query(`create database "${name}"`);
  await client.end();
}

export interface Actor {
  id: string;
  user: User;
  accessToken: string;
  refreshToken: string;
}

export async function startApp() {
  await ensureDatabase();
  const s3 = {
    upload: jest.fn(async (p: any) => ({
      bucket: 'e2e',
      key: p.key,
      url: `https://cdn.example.test/${p.key}`
    })),
    delete: jest.fn(async () => ({ success: true }))
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(S3StorageService)
    .useValue(s3)
    .setLogger(false as any)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    rawBody: true,
    logger: false
  });
  configureApp(app);
  await app.listen(0, '127.0.0.1'); // one server for all requests of the file
  const db = app.get(DataSource);

  // Razorpay's servers, in memory. Signature checks stay the real ones.
  const razorpay = app.get(RazorpayService, { strict: false });
  const orders = new Map<string, any>();
  const payments = new Map<string, any>();
  jest
    .spyOn(razorpay, 'createOrder')
    .mockImplementation(async (amount: number, currency: any, receipt, notes) => {
      const order: any = {
        id: `order_${randomUUID().slice(0, 14)}`,
        amount,
        amount_paid: 0,
        currency,
        receipt,
        notes,
        status: 'created'
      };
      orders.set(order.id, order);
      return order;
    });
  jest
    .spyOn(razorpay, 'getOrderById')
    .mockImplementation(async (id) => orders.get(id));
  jest
    .spyOn(razorpay, 'getPaymentById')
    .mockImplementation(async (id) => payments.get(id));

  /** What the checkout returns once the customer has really paid. */
  const pay = (orderId: string, status = 'captured') => {
    const order = orders.get(orderId);
    const id = `pay_${randomUUID().slice(0, 14)}`;
    payments.set(id, { id, order_id: orderId, status, method: 'upi' });
    if (status === 'captured') {
      Object.assign(order, { status: 'paid', amount_paid: order.amount });
    }
    return {
      razorpay_order_id: orderId,
      razorpay_payment_id: id,
      razorpay_signature: createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
        .update(`${orderId}|${id}`)
        .digest('hex')
    };
  };

  const createUser = async (
    roles: string[] = ['BUYER'],
    extra: Partial<User> = {}
  ): Promise<Actor> => {
    const tag = randomUUID().slice(0, 8);
    const repo = db.getRepository(User);
    const user = await repo.save(
      repo.create({
        firstName: 'Test',
        lastName: tag,
        email: `${tag}@example.test`,
        phoneNumber: `9${randomInt(1e8, 1e9)}`,
        password: await bcrypt.hash(PASSWORD, 4),
        isActive: true,
        roles: roles as any,
        ...extra
      })
    );
    const tokens = await (
      app.get(LoginService, { strict: false }) as any
    ).startSession(user, 'web');
    return { id: user.id, user, ...tokens };
  };

  /** Each call comes from its own IP, so rate limits are not hit by accident. */
  const call = (
    method: string,
    path: string,
    who?: Actor | string | null,
    body?: any
  ) => {
    const ip = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;
    let req = (request(app.getHttpServer()) as any)
      [method.toLowerCase()](path)
      .set('X-Forwarded-For', ip);
    const token = typeof who === 'string' ? who : who?.accessToken;
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    return (body === undefined ? req : req.send(body)) as request.Test;
  };

  return {
    app,
    db,
    s3,
    razorpay,
    orders,
    payments,
    pay,
    createUser,
    call,
    insert: async (table: string, values: Record<string, any>) => {
      const keys = Object.keys(values);
      const rows = await db.query(
        `insert into ${table} (${keys.map((k) => `"${k}"`).join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning *`,
        Object.values(values)
      );
      return rows[0];
    },
    row: async (table: string, id: string) =>
      (await db.query(`select * from ${table} where id = $1`, [id]))[0]
  };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;

const address = {
  door_number: '1',
  street_name: 'Test Street',
  city: 'Test City',
  district: 'Test District',
  state: 'Test State',
  postal_code: '600001',
  country: 'India'
};

export async function createProperty(t: TestApp, owner: Actor, extra = {}) {
  const category = await t.insert('property_categories', {
    name: `Cat ${randomUUID()}`
  });
  return t.insert('properties', {
    title: 'Test home',
    description: 'A test home',
    property_category_id: category.id,
    price: 1000,
    listing_type: 'SALE',
    status: 'AVAILABLE',
    owner_id: owner.id,
    contact_name: 'Olivia Owner',
    contact_phone: '9876501234',
    contact_email: 'olivia.owner@example.test',
    is_published: true,
    approval_status: 'APPROVED',
    ...address,
    ...extra
  });
}

export async function createAd(t: TestApp, owner: Actor, extra = {}) {
  const category = await t.insert('ad_categories', {
    name: `Cat ${randomUUID()}`
  });
  return t.insert('ads', {
    title: 'Test ad',
    description: 'A test ad',
    category_id: category.id,
    price: 100,
    owner_id: owner.id,
    ...address,
    ...extra
  });
}

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
