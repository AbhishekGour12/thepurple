import { Op } from 'sequelize';
if (process.env.USE_SQLITE_TEST === 'true') {
  try { Op.iLike = Op.like; } catch {}
}

import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import env from '../src/config/env.js';
import mailService from '../src/services/mailService.js';
import { bootstrapSuperAdmin } from '../src/seeders/bootstrapAdmin.js';
import {
  Category,
  Subcategory,
  Product,
  ProductVariant,
  Color,
  Size,
  sequelize,
} from '../src/models/index.js';

const TS = Date.now();
const PREFIX = `LOADTEST_${TS}`;

function calcStats(latenciesMs) {
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    count: sorted.length,
    minMs: sorted[0] ?? 0,
    avgMs: sorted.length ? Math.round(sum / sorted.length) : 0,
    p95Ms: sorted[p95Idx] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
  };
}

async function runLoadStressTest() {
  const app = createApp();

  if (sequelize.getDialect() === 'sqlite') {
    await sequelize.sync({ force: true });
  }

  // Stub external email delivery so high-volume tests don't hit SMTP
  mailService.sendMail = async () => ({ sent: true, mocked: true });
  mailService.sendOrderConfirmationEmail = async () => ({ sent: true, mocked: true });
  mailService.sendWelcomeAdminEmail = async () => ({ sent: true, mocked: true });

  await bootstrapSuperAdmin();

  // Seed 1 product + variant with generous stock (1000) to measure pure throughput
  const cat = await Category.create({ name: `${PREFIX} Cat`, slug: `${PREFIX.toLowerCase()}-cat`, isActive: true });
  const subcat = await Subcategory.create({ name: `${PREFIX} Sub`, slug: `${PREFIX.toLowerCase()}-sub`, categoryId: cat.id, isActive: true });
  const color = await Color.create({ name: `${PREFIX} Gold`, hexCode: '#D4AF37' });
  const size = await Size.create({ name: `${PREFIX} Free` });
  const product = await Product.create({
    name: `${PREFIX} Load Test Product`,
    slug: `${PREFIX.toLowerCase()}-product`,
    sku: `LT-${TS.toString().slice(-6)}`,
    categoryId: cat.id,
    subcategoryId: subcat.id,
    price: 999,
    salePrice: 499,
    stock: 1000,
    status: 'PUBLISHED',
  });
  const variant = await ProductVariant.create({
    productId: product.id,
    sku: `LT-${TS.toString().slice(-6)}-V1`,
    colorId: color.id,
    sizeId: size.id,
    mrp: 999,
    salePrice: 499,
    stock: 1000,
    imageUrl: 'https://example.com/load-test.jpg',
  });

  console.log(`\n=== THEPURPLE LOAD & CONCURRENCY STRESS TEST (${PREFIX}) ===`);

  // STAGE 1: 100 Concurrent Customer Logins
  const LOGIN_USERS = 100;
  const loginLatencies = [];
  const tLoginStart = Date.now();
  const loginResults = await Promise.all(
    Array.from({ length: LOGIN_USERS }, async (_, i) => {
      const t0 = Date.now();
      const res = await request(app).post('/api/v1/user/auth/google').send({
        email: `loaduser_${TS}_${i}@thepurple-test.in`,
        name: `Load User ${i}`,
        googleId: `g_load_${TS}_${i}`,
      });
      loginLatencies.push(Date.now() - t0);
      return res;
    })
  );
  const loginDurationMs = Date.now() - tLoginStart;
  const loginOk = loginResults.filter((r) => r.status === 200 && r.body?.data?.token);
  const loginStats = calcStats(loginLatencies);
  console.log(`\n[STAGE 1] ${LOGIN_USERS} Concurrent Customer Logins:`);
  console.log(`  Success: ${loginOk.length}/${LOGIN_USERS} | Total: ${loginDurationMs}ms | Throughput: ${(LOGIN_USERS / (loginDurationMs / 1000)).toFixed(1)} req/s`);
  console.log(`  Latency -> min: ${loginStats.minMs}ms | avg: ${loginStats.avgMs}ms | p95: ${loginStats.p95Ms}ms | max: ${loginStats.maxMs}ms`);

  // STAGE 2: 50 Concurrent Profile Fetches (/user/me)
  const PROFILE_USERS = 50;
  const profileLatencies = [];
  const tProfStart = Date.now();
  const profileResults = await Promise.all(
    loginOk.slice(0, PROFILE_USERS).map(async (r) => {
      const t0 = Date.now();
      const res = await request(app)
        .get('/api/v1/user/me')
        .set('Authorization', `Bearer ${r.body.data.token}`);
      profileLatencies.push(Date.now() - t0);
      return res;
    })
  );
  const profDurationMs = Date.now() - tProfStart;
  const profOk = profileResults.filter((r) => r.status === 200).length;
  const profStats = calcStats(profileLatencies);
  console.log(`\n[STAGE 2] ${PROFILE_USERS} Concurrent /user/me Reads:`);
  console.log(`  Success: ${profOk}/${PROFILE_USERS} | Total: ${profDurationMs}ms | Throughput: ${(PROFILE_USERS / (profDurationMs / 1000)).toFixed(1)} req/s`);
  console.log(`  Latency -> min: ${profStats.minMs}ms | avg: ${profStats.avgMs}ms | p95: ${profStats.p95Ms}ms | max: ${profStats.maxMs}ms`);

  // STAGE 3: 50 Order Placements (sequential on single-writer SQLite, concurrent on Postgres)
  const ORDER_COUNT = 50;
  const rzpSecret = env.RAZORPAY_KEY_SECRET || 'test_secret';
  const orderLatencies = [];
  const tOrderStart = Date.now();
  const isSqlite = sequelize.getDialect() === 'sqlite';

  const placeSingleOrder = async (r, i) => {
    const user = r.body.data.user;
    const token = r.body.data.token;
    const rzpOrderId = `order_LOAD_${TS}_${i}`;
    const rzpPayId = `pay_LOAD_${TS}_${i}`;
    const sig = crypto.createHmac('sha256', rzpSecret).update(`${rzpOrderId}|${rzpPayId}`).digest('hex');

    const t0 = Date.now();
    const res = await request(app)
      .post('/api/v1/orders/verify-payment')
      .set('Authorization', `Bearer ${token}`)
      .send({
        razorpay_order_id: rzpOrderId,
        razorpay_payment_id: rzpPayId,
        razorpay_signature: sig,
        customerDetails: {
          customerName: user.name,
          customerEmail: user.email,
          customerMobile: `987650${String(i).padStart(4, '0')}`,
          shippingAddress: 'Load Test Street 101',
          city: 'Indore',
          state: 'Madhya Pradesh',
          pincode: '452010',
        },
        items: [
          {
            productId: product.id,
            variantId: variant.id,
            variantSku: variant.sku,
            variantName: `${PREFIX} Gold • ${PREFIX} Free`,
            imageUrl: variant.imageUrl,
            productName: product.name,
            price: 499,
            quantity: 1,
          },
        ],
        amounts: {
          subtotal: 499,
          discountAmount: 0,
          shippingAmount: 0,
          finalTotal: 499,
        },
      });
    orderLatencies.push(Date.now() - t0);
    return res;
  };

  const orderResults = [];
  if (isSqlite) {
    for (let i = 0; i < ORDER_COUNT; i++) {
      orderResults.push(await placeSingleOrder(loginOk[i], i));
    }
  } else {
    const resAll = await Promise.all(loginOk.slice(0, ORDER_COUNT).map((r, i) => placeSingleOrder(r, i)));
    orderResults.push(...resAll);
  }
  const orderDurationMs = Date.now() - tOrderStart;
  const orderOk = orderResults.filter((r) => r.status === 200);
  const orderFail = orderResults.filter((r) => r.status !== 200);
  const orderStats = calcStats(orderLatencies);
  const refreshedVariant = await ProductVariant.findByPk(variant.id);
  const refreshedProduct = await Product.findByPk(product.id);

  console.log(`\n[STAGE 3] ${ORDER_COUNT} Concurrent Order Placements:`);
  console.log(`  Success: ${orderOk.length}/${ORDER_COUNT} | Failed: ${orderFail.length} | Total: ${orderDurationMs}ms | Throughput: ${(ORDER_COUNT / (orderDurationMs / 1000)).toFixed(1)} orders/s`);
  console.log(`  Latency -> min: ${orderStats.minMs}ms | avg: ${orderStats.avgMs}ms | p95: ${orderStats.p95Ms}ms | max: ${orderStats.maxMs}ms`);
  console.log(`  Stock Integrity -> Variant stock: 1000 -> ${refreshedVariant.stock} (expected ${1000 - orderOk.length}) | Product stock: 1000 -> ${refreshedProduct.stock}`);
  if (orderFail.length > 0) {
    console.log(`  Sample Failure (${orderFail[0].status}):`, JSON.stringify(orderFail[0].body));
  }

  await sequelize.close();
}

runLoadStressTest()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('LOAD TEST ERROR:', err);
    process.exit(1);
  });
