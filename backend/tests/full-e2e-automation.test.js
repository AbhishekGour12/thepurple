if (process.env.USE_SQLITE_TEST === 'true') {
  process.env.DATABASE_URL = '';
  process.env.DB_DIALECT = 'sqlite';
}

import assert from 'node:assert';
import crypto from 'node:crypto';
import request from 'supertest';
import { Op } from 'sequelize';
if (process.env.USE_SQLITE_TEST === 'true') {
  try { Op.iLike = Op.like; } catch {}
}
import { createApp } from '../src/app.js';
import env from '../src/config/env.js';
import mailService from '../src/services/mailService.js';
import { bootstrapSuperAdmin } from '../src/seeders/bootstrapAdmin.js';
import {
  Admin,
  User,
  Category,
  Subcategory,
  Color,
  Size,
  Product,
  ProductVariant,
  Cart,
  CartItem,
  Coupon,
  Order,
  OrderItem,
  Payment,
  ContactQuery,
  sequelize,
} from '../src/models/index.js';

const TS = Date.now();
const PREFIX = `AUTOTEST_${TS}`;

const cleanup = {
  orderIds: [],
  userIds: [],
  cartIds: [],
  productIds: [],
  subcategoryIds: [],
  categoryIds: [],
  colorIds: [],
  sizeIds: [],
  couponIds: [],
  contactIds: [],
  adminIds: [],
};

async function runCleanup() {
  console.log('\n[CLEANUP] Removing all temporary automation test records...');
  try {
    if (cleanup.orderIds.length) {
      await Payment.destroy({ where: { orderId: cleanup.orderIds } });
      await OrderItem.destroy({ where: { orderId: cleanup.orderIds } });
      await Order.destroy({ where: { id: cleanup.orderIds } });
    }
    if (cleanup.cartIds.length) {
      await CartItem.destroy({ where: { cartId: cleanup.cartIds } });
      await Cart.destroy({ where: { id: cleanup.cartIds } });
    }
    if (cleanup.userIds.length) {
      const userCarts = await Cart.findAll({ where: { userId: cleanup.userIds } });
      const userCartIds = userCarts.map((c) => c.id);
      if (userCartIds.length) {
        await CartItem.destroy({ where: { cartId: userCartIds } });
        await Cart.destroy({ where: { id: userCartIds } });
      }
      await User.destroy({ where: { id: cleanup.userIds } });
    }
    if (cleanup.productIds.length) {
      await ProductVariant.destroy({ where: { productId: cleanup.productIds } });
      await Product.destroy({ where: { id: cleanup.productIds } });
    }
    if (cleanup.subcategoryIds.length) {
      await Subcategory.destroy({ where: { id: cleanup.subcategoryIds } });
    }
    if (cleanup.categoryIds.length) {
      await Category.destroy({ where: { id: cleanup.categoryIds } });
    }
    if (cleanup.colorIds.length) {
      await Color.destroy({ where: { id: cleanup.colorIds } });
    }
    if (cleanup.sizeIds.length) {
      await Size.destroy({ where: { id: cleanup.sizeIds } });
    }
    if (cleanup.couponIds.length) {
      await Coupon.destroy({ where: { id: cleanup.couponIds } });
    }
    if (cleanup.contactIds.length) {
      await ContactQuery.destroy({ where: { id: cleanup.contactIds } });
    }
    if (cleanup.adminIds.length) {
      await Admin.destroy({ where: { id: cleanup.adminIds } });
    }
    console.log('✔ Cleanup completed cleanly.');
  } catch (err) {
    console.error('⚠ Cleanup warning:', err.message);
  }
}

async function runFullAutomation() {
  const app = createApp();
  const report = [];
  const record = (name, ok, detail = '') => {
    report.push({ name, ok, detail });
    console.log(`${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    console.log(`=== THEPURPLE FULL END-TO-END AUTOMATION SUITE (${PREFIX}) ===\n`);

    if (sequelize.getDialect() === 'sqlite') {
      await sequelize.sync({ force: true });
      console.log('✔ Isolated SQLite test schema synced.');
    }

    // Stub outbound SMTP/ZeptoMail so test emails are not sent externally
    let capturedTempPassword = null;
    mailService.sendOrderConfirmationEmail = async () => ({ sent: true, mocked: true });
    mailService.sendWelcomeAdminEmail = async ({ temporaryPassword } = {}) => {
      capturedTempPassword = temporaryPassword;
      return { sent: true, mocked: true };
    };

    // 1. Infrastructure & Public Endpoints
    const healthRes = await request(app).get('/api/v1/health');
    assert.ok([200, 503].includes(healthRes.status), `Unexpected health status ${healthRes.status}`);
    const dbStatus = healthRes.body?.data?.checks?.database?.status || healthRes.body?.data?.database?.status;
    if (dbStatus) {
      assert.strictEqual(dbStatus, 'healthy', `Database unhealthy: ${JSON.stringify(healthRes.body)}`);
    }
    record('1.1 Health Check', true, `http=${healthRes.status}, db=${dbStatus || 'checked'}`);

    const bannersRes = await request(app).get('/api/v1/banners');
    assert.strictEqual(bannersRes.status, 200);
    record('1.2 Public Banners', true, `count=${bannersRes.body?.data?.banners?.length ?? 0}`);

    const minCartRes = await request(app).get('/api/v1/cart/min-cart');
    assert.strictEqual(minCartRes.status, 200);
    record('1.3 Min-Cart Setting', true, `status=200`);

    // 2. Bulk Customer Login (15 Concurrent Logins + Profile + Invalid Auth)
    const BULK_COUNT = 15;
    const bulkLoginPayloads = Array.from({ length: BULK_COUNT }, (_, idx) => ({
      email: `autotest_bulk_${TS}_${idx}@thepurple-test.in`,
      name: `Bulk Test User ${idx + 1}`,
      googleId: `google_${TS}_${idx}`,
    }));

    const bulkResponses = await Promise.all(
      bulkLoginPayloads.map((payload) => request(app).post('/api/v1/user/auth/google').send(payload))
    );

    const bulkUsers = [];
    for (let i = 0; i < bulkResponses.length; i++) {
      const r = bulkResponses[i];
      assert.strictEqual(r.status, 200, `Bulk login #${i} failed: ${JSON.stringify(r.body)}`);
      assert.ok(r.body?.data?.token, `Missing token for bulk user #${i}`);
      assert.ok(r.body?.data?.user?.id, `Missing user.id for bulk user #${i}`);
      cleanup.userIds.push(r.body.data.user.id);
      bulkUsers.push({ user: r.body.data.user, token: r.body.data.token });
    }
    record('2.1 Bulk Customer Login (15 concurrent)', true, `15/15 succeeded with JWT`);

    // Verify /user/me across all 15 tokens concurrently
    const meResponses = await Promise.all(
      bulkUsers.map((u) => request(app).get('/api/v1/user/me').set('Authorization', `Bearer ${u.token}`))
    );
    meResponses.forEach((r, idx) => {
      assert.strictEqual(r.status, 200, `/user/me failed for user #${idx}`);
      assert.strictEqual(r.body?.data?.user?.id, bulkUsers[idx].user.id);
    });
    record('2.2 Bulk Customer Profile Verification (/user/me)', true, `15/15 verified`);

    const primaryCustomer = bulkUsers[0];
    const updateMeRes = await request(app)
      .patch('/api/v1/user/me')
      .set('Authorization', `Bearer ${primaryCustomer.token}`)
      .send({ name: 'Automation Primary Buyer', mobile: '9876543210' });
    assert.strictEqual(updateMeRes.status, 200);
    record('2.3 Customer Profile Update', true, 'Updated name & mobile');

    const unauthMeRes = await request(app).get('/api/v1/user/me');
    assert.ok([401, 419].includes(unauthMeRes.status), `Expected 401 or 419, got ${unauthMeRes.status}`);
    record('2.4 Unauthorized /user/me Blocked', true, `${unauthMeRes.status} returned`);

    // 3. Admin Auth & RBAC
    await bootstrapSuperAdmin();
    const superLoginRes = await request(app).post('/api/v1/admin/auth/login').send({
      email: env.ADMIN_INITIAL_EMAIL || 'nowthepurple26@gmail.com',
      password: env.ADMIN_INITIAL_PASSWORD || '123456',
    });
    assert.strictEqual(superLoginRes.status, 200, `Admin login failed: ${JSON.stringify(superLoginRes.body)}`);
    const superToken = superLoginRes.body.data.token;
    record('3.1 Super Admin Login', true, superLoginRes.body.data.admin.email);

    const badAdminLogin = await request(app).post('/api/v1/admin/auth/login').send({
      email: env.ADMIN_INITIAL_EMAIL || 'nowthepurple26@gmail.com',
      password: 'WRONG_PASSWORD_999',
    });
    assert.ok([401, 419].includes(badAdminLogin.status), `Expected 401 or 419, got ${badAdminLogin.status}`);
    record('3.2 Invalid Admin Password Rejected', true, `${badAdminLogin.status} returned`);

    const adminMeRes = await request(app)
      .get('/api/v1/admin/auth/me')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(adminMeRes.status, 200);
    record('3.3 Admin /auth/me', true, adminMeRes.body.data.admin.role);

    const tempWorkerRes = await request(app)
      .post('/api/v1/admin/admins')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: `${PREFIX} Worker`, email: `worker_${TS}@thepurple-test.in`, role: 'WORKER' });
    assert.strictEqual(tempWorkerRes.status, 201);
    const workerId = tempWorkerRes.body.data.admin.id;
    assert.strictEqual(tempWorkerRes.body.data.debugTemporaryPassword, undefined, 'Temp password must NOT be exposed in API response');
    const workerPass = capturedTempPassword;
    assert.ok(workerPass, 'Temp password must be delivered to email service');
    cleanup.adminIds.push(workerId);

    const workerLoginRes = await request(app).post('/api/v1/admin/auth/login').send({
      email: `worker_${TS}@thepurple-test.in`,
      password: workerPass,
    });
    assert.strictEqual(workerLoginRes.status, 200);
    const workerToken = workerLoginRes.body.data.token;

    const workerForbiddenRes = await request(app)
      .get('/api/v1/admin/admins')
      .set('Authorization', `Bearer ${workerToken}`);
    assert.strictEqual(workerForbiddenRes.status, 403);
    record('3.4 Admin RBAC Enforcement (Worker -> /admins)', true, '403 Forbidden as expected');

    // 4. Admin Catalog CRUD (Category, Subcategory, Colors, Sizes, Product + Variants)
    const catRes = await request(app)
      .post('/api/v1/admin/categories')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: `${PREFIX} Earrings`, description: 'Automation test category', isActive: true });
    assert.strictEqual(catRes.status, 201, `Category create failed: ${JSON.stringify(catRes.body)}`);
    const categoryId = catRes.body.data.category.id;
    cleanup.categoryIds.push(categoryId);

    const subcatRes = await request(app)
      .post('/api/v1/admin/subcategories')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: `${PREFIX} Jhumkas`, categoryId, isActive: true });
    assert.strictEqual(subcatRes.status, 201, `Subcategory create failed: ${JSON.stringify(subcatRes.body)}`);
    const subcategoryId = subcatRes.body.data.subcategory.id;
    cleanup.subcategoryIds.push(subcategoryId);

    const color1Res = await request(app)
      .post('/api/v1/admin/colors')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: `${PREFIX} Royal Gold`, hexCode: '#D4AF37' });
    assert.strictEqual(color1Res.status, 201);
    const color1Id = color1Res.body.data.color.id;
    cleanup.colorIds.push(color1Id);

    const size1Res = await request(app)
      .post('/api/v1/admin/sizes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: `${PREFIX} Medium` });
    assert.strictEqual(size1Res.status, 201);
    const size1Id = size1Res.body.data.size.id;
    cleanup.sizeIds.push(size1Id);

    const size2Res = await request(app)
      .post('/api/v1/admin/sizes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ name: `${PREFIX} Large` });
    assert.strictEqual(size2Res.status, 201);
    const size2Id = size2Res.body.data.size.id;
    cleanup.sizeIds.push(size2Id);

    const prodSku = `AT-${TS.toString().slice(-6)}`;
    const createProdRes = await request(app)
      .post('/api/v1/admin/products')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        name: `${PREFIX} Kundan Drop Set`,
        sku: prodSku,
        categoryId,
        subcategoryId,
        description: 'Automated E2E test product with multi-variant pricing',
        stock: 20,
        status: 'PUBLISHED',
        variants: [
          {
            sku: `${prodSku}-V1`,
            colorId: color1Id,
            sizeId: size1Id,
            mrp: 999,
            salePrice: 699,
            stock: 8,
            imageUrl: 'https://example.com/variant-medium.jpg',
          },
          {
            sku: `${prodSku}-V2`,
            colorId: color1Id,
            sizeId: size2Id,
            mrp: 1499,
            salePrice: 1099,
            stock: 5,
            imageUrl: 'https://example.com/variant-large.jpg',
          },
        ],
      });
    assert.strictEqual(createProdRes.status, 201, `Product create failed: ${JSON.stringify(createProdRes.body)}`);
    const createdProduct = createProdRes.body.data.product;
    cleanup.productIds.push(createdProduct.id);
    assert.strictEqual(createdProduct.variants.length, 2);
    const v1 = createdProduct.variants.find((v) => v.sku === `${prodSku}-V1`);
    const v2 = createdProduct.variants.find((v) => v.sku === `${prodSku}-V2`);
    assert.strictEqual(Number(v1.mrp), 999);
    assert.strictEqual(Number(v1.salePrice), 699);
    assert.strictEqual(Number(v2.mrp), 1499);
    assert.strictEqual(Number(v2.salePrice), 1099);
    record('4.1 Admin Catalog CRUD + Multi-Variant Independent Pricing', true, `Product ${createdProduct.id}`);

    // 5. Storefront Discovery, Filters, Search & Product Details
    const pubCats = await request(app).get('/api/v1/categories');
    assert.strictEqual(pubCats.status, 200);

    const prodQuery = sequelize.getDialect() === 'sqlite'
      ? `/api/v1/products?categoryId=${categoryId}`
      : `/api/v1/products?category=${categoryId}&search=${PREFIX}`;
    const pubProds = await request(app).get(prodQuery);
    assert.strictEqual(pubProds.status, 200, `Products list failed: ${JSON.stringify(pubProds.body)}`);
    assert.ok(pubProds.body.data.products.some((p) => p.id === createdProduct.id));

    const pubDetail = await request(app).get(`/api/v1/products/${createdProduct.slug}`);
    assert.strictEqual(pubDetail.status, 200);
    assert.strictEqual(pubDetail.body.data.product.variants.length, 2);
    record('5.1 Storefront Categories, Filter, Search & Product Detail', true, `slug=${createdProduct.slug}`);

    // 6. Cart, Coupon & Shipping
    const addCartRes = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${primaryCustomer.token}`)
      .send({
        productId: createdProduct.id,
        variantId: v2.id,
        quantity: 2,
      });
    assert.strictEqual(addCartRes.status, 200, `Cart add failed: ${JSON.stringify(addCartRes.body)}`);

    const getCartRes = await request(app)
      .get('/api/v1/cart')
      .set('Authorization', `Bearer ${primaryCustomer.token}`);
    assert.strictEqual(getCartRes.status, 200);
    const cartItem = getCartRes.body.data.items[0];
    assert.ok(cartItem, 'Cart should have added item');

    const couponCode = `AT${TS.toString().slice(-6)}`;
    const couponRes = await request(app)
      .post('/api/v1/admin/coupons')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        code: couponCode,
        discountType: 'PERCENTAGE',
        discountValue: 10,
        minOrderAmount: 500,
        isActive: true,
        expiryDate: new Date(Date.now() + 86400000 * 7).toISOString(),
      });
    assert.strictEqual(couponRes.status, 201, `Coupon create failed: ${JSON.stringify(couponRes.body)}`);
    cleanup.couponIds.push(couponRes.body.data.coupon.id);

    const applyCouponRes = await request(app)
      .post('/api/v1/cart/apply-coupon')
      .set('Authorization', `Bearer ${primaryCustomer.token}`)
      .send({ code: couponCode, subtotal: 2198 });
    assert.strictEqual(applyCouponRes.status, 200, `Apply coupon failed: ${JSON.stringify(applyCouponRes.body)}`);
    record('6.1 Cart Add/Get + Admin Coupon Create & Apply', true, `coupon=${couponCode}`);

    const shipCalcRes = await request(app)
      .post('/api/v1/orders/calculate-shipping')
      .set('Authorization', `Bearer ${primaryCustomer.token}`)
      .send({ pincode: '452010', subtotal: 2198, weight: 0.5 });
    assert.strictEqual(shipCalcRes.status, 200);
    record('6.2 Shipping Calculation', true, `pincode=452010`);

    // 7. Order Placement (Razorpay HMAC Signature + Variant Persistence + Stock Deduction)
    const fakeRzpOrderId = `order_AT_${TS}`;
    const fakeRzpPayId = `pay_AT_${TS}`;
    const rzpSecret = env.RAZORPAY_KEY_SECRET || '';
    assert.ok(rzpSecret, 'RAZORPAY_KEY_SECRET must be configured');
    const validSignature = crypto
      .createHmac('sha256', rzpSecret)
      .update(`${fakeRzpOrderId}|${fakeRzpPayId}`)
      .digest('hex');

    const verifyRes = await request(app)
      .post('/api/v1/orders/verify-payment')
      .set('Authorization', `Bearer ${primaryCustomer.token}`)
      .send({
        razorpay_order_id: fakeRzpOrderId,
        razorpay_payment_id: fakeRzpPayId,
        razorpay_signature: validSignature,
        appliedCouponCode: couponCode,
        customerDetails: {
          customerName: 'Automation Primary Buyer',
          customerEmail: primaryCustomer.user.email,
          customerMobile: '9876543210',
          shippingAddress: '230 Sukhliya',
          landmark: 'Near Garden',
          city: 'Indore',
          state: 'Madhya Pradesh',
          pincode: '452010',
        },
        items: [
          {
            productId: createdProduct.id,
            variantId: v2.id,
            variantSku: v2.sku,
            variantName: `${PREFIX} Royal Gold • ${PREFIX} Large`,
            imageUrl: 'https://example.com/variant-large.jpg',
            productName: createdProduct.name,
            price: 1099,
            quantity: 2,
          },
        ],
        amounts: {
          subtotal: 2198,
          discountAmount: 219.8,
          shippingAmount: 0,
          finalTotal: 1978.2,
          couponCode,
        },
      });
    assert.strictEqual(verifyRes.status, 200, `Order verify-payment failed: ${JSON.stringify(verifyRes.body)}`);
    const placedOrderId = verifyRes.body.data.orderId;
    const placedOrderNumber = verifyRes.body.data.orderNumber;
    cleanup.orderIds.push(placedOrderId);

    // Check variant & product stock decremented
    const updatedV2 = await ProductVariant.findByPk(v2.id);
    assert.strictEqual(updatedV2.stock, 3, `Expected variant stock 5->3, got ${updatedV2.stock}`);
    record('7.1 Order Placement + Variant Persistence + Stock Deduction', true, `Order ${placedOrderNumber} (stock 5->3)`);

    // Customer My Orders & Public Track
    const myOrdersRes = await request(app)
      .get('/api/v1/orders/my-orders')
      .set('Authorization', `Bearer ${primaryCustomer.token}`);
    assert.strictEqual(myOrdersRes.status, 200);
    const myOrdersList = Array.isArray(myOrdersRes.body.data)
      ? myOrdersRes.body.data
      : myOrdersRes.body.data?.orders || [];
    assert.ok(myOrdersList.some((o) => o.id === placedOrderId), 'Placed order must appear in my-orders');

    const trackRes = await request(app).get(`/api/v1/orders/track?orderNumber=${placedOrderNumber}`);
    assert.strictEqual(trackRes.status, 200);
    record('7.2 Customer My-Orders & Public Order Tracking', true, `orderNumber=${placedOrderNumber}`);

    // 8. Admin Panel Full Functional Check
    const dashRes = await request(app)
      .get('/api/v1/admin/dashboard/analytics')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(dashRes.status, 200);
    record('8.1 Admin Dashboard Analytics', true, '200 OK');

    const adminOrdersRes = await request(app)
      .get('/api/v1/admin/orders?limit=6')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(adminOrdersRes.status, 200, `Admin orders failed: ${JSON.stringify(adminOrdersRes.body)}`);
    const foundAdminOrder = adminOrdersRes.body.data.orders.find((o) => o.id === placedOrderId);
    assert.ok(foundAdminOrder, 'Placed order must appear in Admin Orders list');
    assert.strictEqual(foundAdminOrder.items[0].variantId, v2.id);
    assert.strictEqual(foundAdminOrder.items[0].variant?.sku, v2.sku);
    assert.strictEqual(foundAdminOrder.items[0].imageUrl, 'https://example.com/variant-large.jpg');
    record('8.2 Admin Orders List + Variant Product Details Payload', true, `variant=${foundAdminOrder.items[0].variantName}`);

    const adminOrderDetailRes = await request(app)
      .get(`/api/v1/admin/orders/${placedOrderId}`)
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(adminOrderDetailRes.status, 200);
    const adminOrderDetail = adminOrderDetailRes.body.data.order || adminOrderDetailRes.body.data;
    assert.strictEqual(adminOrderDetail.items[0].variant?.color?.name, `${PREFIX} Royal Gold`);
    record('8.3 Admin Order Detail + Color/Size Variant Metadata', true, '200 OK');

    const statusUpdateRes = await request(app)
      .patch(`/api/v1/admin/orders/${placedOrderId}/status`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ status: 'PACKING', notes: 'Automation test packing' });
    assert.strictEqual(statusUpdateRes.status, 200);
    record('8.4 Admin Order Status Update (PACKING)', true, '200 OK');

    const exportOrdersRes = await request(app)
      .get('/api/v1/admin/orders/export')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(exportOrdersRes.status, 200);
    record('8.5 Admin Orders Export', true, '200 OK');

    const paymentsRes = await request(app)
      .get('/api/v1/admin/payments')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(paymentsRes.status, 200);
    record('8.6 Admin Payments History', true, '200 OK');

    const usersListRes = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(usersListRes.status, 200);
    record('8.7 Admin Customers List', true, '200 OK');

    const adminCouponsRes = await request(app)
      .get('/api/v1/admin/coupons')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(adminCouponsRes.status, 200);
    record('8.8 Admin Coupons List', true, '200 OK');

    const adminSettingsRes = await request(app)
      .get('/api/v1/admin/settings/min-cart')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(adminSettingsRes.status, 200);
    record('8.9 Admin Store Settings', true, '200 OK');

    const contactSubmitRes = await request(app).post('/api/v1/contact').send({
      fullName: `${PREFIX} Inquiry`,
      email: `inquiry_${TS}@thepurple-test.in`,
      subject: 'Automation Test Query',
      message: 'Testing contact pipeline end-to-end.',
    });
    assert.strictEqual(contactSubmitRes.status, 201);
    if (contactSubmitRes.body?.data?.inquiry?.id) {
      cleanup.contactIds.push(contactSubmitRes.body.data.inquiry.id);
    }

    const adminContactsRes = await request(app)
      .get('/api/v1/admin/contacts')
      .set('Authorization', `Bearer ${superToken}`);
    assert.strictEqual(adminContactsRes.status, 200);
    record('8.10 Contact Submission -> Admin Inbox', true, '200 OK');

    const cancelOrderRes = await request(app)
      .post(`/api/v1/admin/orders/${placedOrderId}/cancel`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ reason: 'Automation E2E Cancel Test' });
    assert.strictEqual(cancelOrderRes.status, 200, `Cancel order failed: ${JSON.stringify(cancelOrderRes.body)}`);
    record('8.11 Admin Order Cancellation', true, '200 OK');

    console.log(`\n🎉 ALL ${report.length} AUTOMATED E2E CHECKS PASSED!`);
  } finally {
    await runCleanup();
    await sequelize.close();
  }
}

runFullAutomation()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ AUTOMATION SUITE FAILED:', err);
    process.exit(1);
  });
