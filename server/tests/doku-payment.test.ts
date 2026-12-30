// tests/doku-payment.test.ts
// Automated Unit & Route Tests untuk DOKU SNAP BI Direct QRIS (100% terisolasi, 0 hit live Supabase / live DOKU)

import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import {
  DokuService,
  computeCheckoutDigest,
  formatCheckoutUtcTimestamp,
  formatSnapAmount,
  formatSnapWibTimestamp,
  signCheckoutRequest,
  signSnapAsymmetric,
  signSnapSymmetric,
} from '../src/services/doku.service.js';
import { paymentRoutes } from '../src/routes/payment.routes.js';

const { privateKey: TEST_PRIVATE_PEM, publicKey: TEST_PUBLIC_PEM } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TEST_CLIENT_ID = 'BRN-TEST-MINJA-001';
const TEST_SECRET_KEY = 'SK-TEST-MINJA-SECRET-987654321';
const TEST_MERCHANT_ID = '2997';

const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'DATABASE_URL',
  'JWT_SECRET',
  'BOOTH_API_KEY',
  'NODE_ENV',
  'DOKU_MODE',
  'DOKU_CHECKOUT_METHODS',
  'DOKU_CLIENT_ID',
  'DOKU_SECRET_KEY',
  'DOKU_PRIVATE_KEY',
  'DOKU_PRIVATE_KEY_PATH',
  'DOKU_MERCHANT_ID',
  'DOKU_TERMINAL_ID',
  'DOKU_IS_PRODUCTION',
];

describe('DOKU SNAP BI Direct QRIS Service & Routes (Isolated)', () => {
  beforeAll(() => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
    }
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minja_test_mock';
    process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
    process.env['BOOTH_API_KEY'] = 'test-booth-key';
    process.env['NODE_ENV'] = 'test';
    process.env['DOKU_CLIENT_ID'] = TEST_CLIENT_ID;
    process.env['DOKU_SECRET_KEY'] = TEST_SECRET_KEY;
    process.env['DOKU_PRIVATE_KEY'] = TEST_PRIVATE_PEM;
    process.env['DOKU_PRIVATE_KEY_PATH'] = '';
    process.env['DOKU_MERCHANT_ID'] = TEST_MERCHANT_ID;
    process.env['DOKU_TERMINAL_ID'] = 'MJA01';
    process.env['DOKU_IS_PRODUCTION'] = 'false';
    reloadEnv();
  });

  beforeEach(() => {
    DokuService.clearCachesForTesting();
  });

  afterAll(() => {
    DokuService.clearCachesForTesting();
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    reloadEnv();
  });

  it('signs SNAP BI Asymmetric RSA-SHA256 verifiable with corresponding Public Key', () => {
    const ts = formatSnapWibTimestamp(new Date('2026-11-28T06:00:00.000Z'));
    expect(ts).toBe('2026-11-28T13:00:00+07:00');
    expect(formatSnapAmount(35000)).toBe('35000.00');

    const sig = signSnapAsymmetric(TEST_CLIENT_ID, ts, TEST_PRIVATE_PEM);
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${TEST_CLIENT_ID}|${ts}`, 'utf8');
    verifier.end();
    expect(verifier.verify(TEST_PUBLIC_PEM, sig, 'base64')).toBe(true);
  });

  it('generates QRIS qrContent, caches B2B token, and serves 3s polling from RAM (0 DB calls)', async () => {
    let tokenCalls = 0;
    let qrCalls = 0;

    const mockFetch: typeof fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/access-token/b2b')) {
        tokenCalls++;
        expect(init?.headers?.['X-CLIENT-KEY']).toBe(TEST_CLIENT_ID);
        expect(init?.headers?.['X-SIGNATURE']).toBeTruthy();
        return new Response(
          JSON.stringify({
            responseCode: '2007300',
            responseMessage: 'Successful',
            accessToken: 'tok_doku_mock_123',
            tokenType: 'Bearer',
            expiresIn: '900',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/qr/qr-mpm-generate')) {
        qrCalls++;
        expect(init?.headers?.Authorization).toBe('Bearer tok_doku_mock_123');
        expect(init?.headers?.['X-PARTNER-ID']).toBe(TEST_CLIENT_ID);
        expect(init?.headers?.['CHANNEL-ID']).toBe('H2H');
        return new Response(
          JSON.stringify({
            responseCode: '2004700',
            responseMessage: 'Successful',
            referenceNo: `DKREF-${qrCalls}`,
            partnerReferenceNo: JSON.parse(String(init?.body || '{}')).partnerReferenceNo,
            qrContent: '00020101021226620013ID.CO.DOKU.WWW01189360089900000029976304ABCD',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    }) as any;

    const dbReads = { count: 0 };
    const mockPrisma: any = {
      session: { findUnique: async () => null },
      payment: {
        findUnique: async () => {
          dbReads.count++;
          return null;
        },
      },
    };

    const service = new DokuService(mockPrisma, mockFetch);

    const charge1 = await service.createQrisCharge({
      orderId: 'MJA-ORDER-1001',
      grossAmount: 35000,
      kioskCode: 'MJA-01',
      validitySeconds: 180,
    });
    expect(charge1.success).toBe(true);
    expect(charge1.qrString).toContain('000201010212');
    expect(charge1.referenceNo).toBe('DKREF-1');

    // Charge ke-2 harus memakai token B2B yang ter-cache di RAM
    const charge2 = await service.createQrisCharge({
      orderId: 'MJA-ORDER-1002',
      grossAmount: 50000,
      kioskCode: 'MJA-01',
    });
    expect(charge2.success).toBe(true);
    expect(tokenCalls).toBe(1);
    expect(qrCalls).toBe(2);

    // Polling segera (< 6 detik) dibalas dari RAM cache tanpa menyentuh DB atau DOKU
    const poll = await service.getOrderStatus('MJA-ORDER-1001');
    expect(poll.success).toBe(true);
    expect(poll.status).toBe('pending');
    expect(poll.source).toBe('ram_cache');
    expect(dbReads.count).toBe(0);
  });

  it('validates webhook HMAC-SHA512 signature, guards amount spoofing, and settles idempotently', async () => {
    const mockFetch: typeof fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('/access-token/b2b')) {
        return new Response(JSON.stringify({ accessToken: 'tok_wh_1', expiresIn: '900' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          responseCode: '2004700',
          referenceNo: 'DKREF-WH-1',
          qrContent: '000201010212MOCKQR',
        }),
        { status: 200 }
      );
    }) as any;

    const service = new DokuService(undefined, mockFetch);
    await service.createQrisCharge({ orderId: 'MJA-WH-01', grossAmount: 35000 });

    const endpointPath = '/api/payments/doku/webhook';
    const ts = formatSnapWibTimestamp();
    const webhookBody = {
      partnerReferenceNo: 'MJA-WH-01',
      referenceNo: 'DKREF-WH-1',
      amount: { value: '35000.00', currency: 'IDR' },
      latestTransactionStatus: '00',
      paidTime: ts,
    };
    const rawBody = JSON.stringify(webhookBody);

    // 1. Tolak signature palsu (401)
    const badSig = await service.handleWebhookNotification({
      method: 'POST',
      endpointPath,
      rawBody,
      body: webhookBody,
      headers: {
        'x-timestamp': ts,
        'x-signature': 'forged-signature-invalid',
      },
    });
    expect(badSig.httpStatus).toBe(401);
    expect(badSig.responseCode).toBe('4015600');

    // 2. Tolak nominal yang dimanipulasi (400)
    const spoofedBody = { ...webhookBody, amount: { value: '1000.00', currency: 'IDR' } };
    const spoofedRaw = JSON.stringify(spoofedBody);
    const spoofedSig = signSnapSymmetric({
      method: 'POST',
      endpointPath,
      accessToken: '',
      body: spoofedRaw,
      timestamp: ts,
      secretKey: TEST_SECRET_KEY,
    });
    const spoofRes = await service.handleWebhookNotification({
      method: 'POST',
      endpointPath,
      rawBody: spoofedRaw,
      body: spoofedBody,
      headers: { 'x-timestamp': ts, 'x-signature': spoofedSig },
    });
    expect(spoofRes.httpStatus).toBe(400);
    expect(spoofRes.responseCode).toBe('4005601');

    // 3. Terima webhook sah -> status berubah jadi settlement & balas 2005600
    const validSig = signSnapSymmetric({
      method: 'POST',
      endpointPath,
      accessToken: '',
      body: rawBody,
      timestamp: ts,
      secretKey: TEST_SECRET_KEY,
    });
    const okRes = await service.handleWebhookNotification({
      method: 'POST',
      endpointPath,
      rawBody,
      body: webhookBody,
      headers: { 'x-timestamp': ts, 'x-signature': validSig },
    });
    expect(okRes.httpStatus).toBe(200);
    expect(okRes.responseCode).toBe('2005600');
    expect(okRes.status).toBe('settlement');

    // Status polling langsung settled dari RAM
    const st = await service.getOrderStatus('MJA-WH-01');
    expect(st.status).toBe('settlement');
    expect(st.source).toBe('ram_cache');

    // 4. Retry webhook duplikat tetap idempoten (200 / 2005600)
    const dupRes = await service.handleWebhookNotification({
      method: 'POST',
      endpointPath,
      rawBody,
      body: webhookBody,
      headers: { 'x-timestamp': ts, 'x-signature': validSig },
    });
    expect(dupRes.httpStatus).toBe(200);
    expect(dupRes.responseCode).toBe('2005600');
  });

  it('triggers throttled fallback qr-mpm-query when webhook has not arrived after 6s', async () => {
    let queryCalls = 0;
    const mockFetch: typeof fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('/access-token/b2b')) {
        return new Response(JSON.stringify({ accessToken: 'tok_fb_1', expiresIn: '900' }), { status: 200 });
      }
      if (url.includes('/qr/qr-mpm-generate')) {
        return new Response(
          JSON.stringify({
            responseCode: '2004700',
            referenceNo: 'DKREF-FB-1',
            qrContent: '000201010212FBQR',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/qr/qr-mpm-query')) {
        queryCalls++;
        return new Response(
          JSON.stringify({
            responseCode: '2005100',
            originalReferenceNo: 'DKREF-FB-1',
            latestTransactionStatus: '00',
            paidTime: formatSnapWibTimestamp(),
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as any;

    const service = new DokuService(undefined, mockFetch);
    await service.createQrisCharge({ orderId: 'MJA-FB-01', grossAmount: 40000 });

    // Simulasikan order sudah menunggu 7 detik tanpa webhook
    const cached = DokuService.getCachedOrder('MJA-FB-01');
    expect(cached).toBeDefined();
    if (cached) cached.createdAtMs = Date.now() - 7000;

    const status = await service.getOrderStatus('MJA-FB-01');
    expect(queryCalls).toBe(1);
    expect(status.status).toBe('settlement');
    expect(status.source).toBe('doku_query');
  });

  it('exposes /api/payments/doku/health & /api/payments/doku/webhook via Fastify routes cleanly', async () => {
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      kiosk: {
        findUnique: async ({ where }: any) =>
          where.apiKey === 'booth-key-valid'
            ? { id: 'k1', code: 'MJA-01', name: 'Booth 1', isLocked: false }
            : null,
        findFirst: async () => null,
      },
      payment: {
        findUnique: async () => null,
        update: async () => ({}),
      },
    } as any);

    await app.register(paymentRoutes);

    const healthRes = await app.inject({
      method: 'GET',
      url: '/api/payments/doku/health',
      headers: { 'x-booth-key': 'booth-key-valid' },
    });
    expect(healthRes.statusCode).toBe(200);
    const healthJson = JSON.parse(healthRes.body);
    expect(healthJson.success).toBe(true);
    expect(healthJson.data.configured).toBe(true);
    expect(healthJson.data.environment).toBe('sandbox');

    // Webhook HTTP route dengan signature valid
    const ts = formatSnapWibTimestamp();
    const bodyObj = {
      partnerReferenceNo: 'MJA-HTTP-WH-1',
      referenceNo: 'DK-HTTP-1',
      amount: { value: '25000.00', currency: 'IDR' },
      latestTransactionStatus: '00',
    };
    const rawStr = JSON.stringify(bodyObj);
    const sig = signSnapSymmetric({
      method: 'POST',
      endpointPath: '/api/payments/doku/webhook',
      accessToken: '',
      body: rawStr,
      timestamp: ts,
      secretKey: TEST_SECRET_KEY,
    });

    const whRes = await app.inject({
      method: 'POST',
      url: '/api/payments/doku/webhook',
      headers: {
        'content-type': 'application/json',
        'x-timestamp': ts,
        'x-signature': sig,
      },
      payload: rawStr,
    });
    expect(whRes.statusCode).toBe(200);
    expect(JSON.parse(whRes.body)).toEqual({
      responseCode: '2005600',
      responseMessage: 'Successful',
    });

    await app.close();
  });
});

describe('DOKU Checkout API Mode — Tanpa Merchant ID / Tanpa ASPI SNAP BI (Isolated)', () => {
  const savedCheckoutEnv: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const k of ENV_KEYS) {
      savedCheckoutEnv[k] = process.env[k];
    }
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minja_test_mock';
    process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
    process.env['BOOTH_API_KEY'] = 'test-booth-key';
    process.env['NODE_ENV'] = 'test';
    process.env['DOKU_MODE'] = 'auto';
    process.env['DOKU_CHECKOUT_METHODS'] = 'QRIS';
    process.env['DOKU_CLIENT_ID'] = TEST_CLIENT_ID;
    process.env['DOKU_SECRET_KEY'] = TEST_SECRET_KEY;
    // Sengaja KOSONGKAN Merchant ID & RSA Private Key untuk membuktikan Checkout jalan tanpa SNAP BI
    process.env['DOKU_MERCHANT_ID'] = '';
    process.env['DOKU_PRIVATE_KEY'] = '';
    process.env['DOKU_PRIVATE_KEY_PATH'] = '';
    process.env['DOKU_IS_PRODUCTION'] = 'false';
    reloadEnv();
  });

  beforeEach(() => {
    DokuService.clearCachesForTesting();
  });

  afterAll(() => {
    DokuService.clearCachesForTesting();
    for (const k of ENV_KEYS) {
      if (savedCheckoutEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedCheckoutEnv[k];
    }
    reloadEnv();
  });

  it('auto-selects checkout mode when Merchant ID & RSA Key are empty and computes spec-exact HMACSHA256 signatures', () => {
    const svc = new DokuService();
    const cfg = svc.getConfigStatus();
    expect(cfg.mode).toBe('checkout');
    expect(cfg.configured).toBe(true);
    expect(cfg.missingFields).toEqual([]);
    expect(cfg.checkoutMethods).toEqual(['QRIS']);
    expect(cfg.webhookUrl).toContain('/api/payments/doku/checkout-webhook');

    const body = JSON.stringify({ order: { amount: 35000 } });
    const digest = computeCheckoutDigest(body);
    const ts = '2026-12-30T16:40:00Z';
    const postSig = signCheckoutRequest({
      clientId: TEST_CLIENT_ID,
      requestId: 'req-123',
      requestTimestamp: ts,
      requestTarget: '/checkout/v1/payment',
      body,
      secretKey: TEST_SECRET_KEY,
    });
    const expectedPost =
      'HMACSHA256=' +
      crypto
        .createHmac('sha256', TEST_SECRET_KEY)
        .update(
          `Client-Id:${TEST_CLIENT_ID}\nRequest-Id:req-123\nRequest-Timestamp:${ts}\nRequest-Target:/checkout/v1/payment\nDigest:${digest}`,
          'utf8'
        )
        .digest('base64');
    expect(postSig).toBe(expectedPost);

    const getSig = signCheckoutRequest({
      clientId: TEST_CLIENT_ID,
      requestId: 'req-456',
      requestTimestamp: ts,
      requestTarget: '/orders/v1/status/INV-001',
      secretKey: TEST_SECRET_KEY,
    });
    const expectedGet =
      'HMACSHA256=' +
      crypto
        .createHmac('sha256', TEST_SECRET_KEY)
        .update(
          `Client-Id:${TEST_CLIENT_ID}\nRequest-Id:req-456\nRequest-Timestamp:${ts}\nRequest-Target:/orders/v1/status/INV-001`,
          'utf8'
        )
        .digest('base64');
    expect(getSig).toBe(expectedGet);
  });

  it('creates dynamic QRIS Checkout URL, verifies live testConnection (404=OK, 401=FAIL), & polls /orders/v1/status', async () => {
    let checkoutCalls = 0;
    let statusCalls = 0;

    const mockFetch: typeof fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/checkout/v1/payment')) {
        checkoutCalls++;
        expect(init?.headers?.['Client-Id']).toBe(TEST_CLIENT_ID);
        expect(String(init?.headers?.Signature || '')).toMatch(/^HMACSHA256=/);
        const parsed = JSON.parse(String(init?.body || '{}'));
        expect(parsed.order.amount).toBe(35000);
        expect(parsed.payment.payment_method_types).toEqual(['QRIS']);
        return new Response(
          JSON.stringify({
            response: {
              order: { amount: 35000, invoice_number: parsed.order.invoice_number },
              payment: {
                url: 'https://sandbox.doku.com/checkout/link/MOCK-QRIS-TOKEN-001',
                token_id: 'MOCK-QRIS-TOKEN-001',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/orders/v1/status/MINJA-PING-')) {
        return new Response(JSON.stringify({ error: { message: 'Order not found' } }), { status: 404 });
      }

      if (url.includes('/orders/v1/status/MJA-CHK-001')) {
        statusCalls++;
        return new Response(
          JSON.stringify({
            order: { invoice_number: 'MJA-CHK-001', amount: 35000, currency: 'IDR' },
            transaction: { status: 'SUCCESS', date: formatCheckoutUtcTimestamp(), original_request_id: 'REQ-OK-1' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      throw new Error(`Unexpected Checkout URL: ${url}`);
    }) as any;

    const svc = new DokuService(undefined, mockFetch);

    // 1. testConnection -> 404 berarti Client-Id + Secret-Key HMAC terverifikasi sah
    const pingRes = await svc.testConnection();
    expect(pingRes.success).toBe(true);
    expect(pingRes.mode).toBe('checkout');

    // 1b. testConnection -> 401 berarti kredensial ditolak
    const badSvc = new DokuService(undefined, (async () => new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 })) as any);
    const badPing = await badSvc.testConnection();
    expect(badPing.success).toBe(false);

    // 2. createQrisCharge otomatis memanggil /checkout/v1/payment
    const charge = await svc.createQrisCharge({
      orderId: 'MJA-CHK-001',
      grossAmount: 35000,
      itemName: 'Paket Studio 2 Lembar',
      validitySeconds: 180,
    });
    expect(charge.success).toBe(true);
    expect(charge.mode).toBe('checkout');
    expect(charge.paymentUrl).toBe('https://sandbox.doku.com/checkout/link/MOCK-QRIS-TOKEN-001');
    expect(checkoutCalls).toBe(1);

    // 3. Polling cepat (<6s) -> langsung dari RAM
    const fastPoll = await svc.getOrderStatus('MJA-CHK-001');
    expect(fastPoll.status).toBe('pending');
    expect(fastPoll.source).toBe('ram_cache');
    expect(statusCalls).toBe(0);

    // 4. Setelah >6 detik -> fallback GET /orders/v1/status/MJA-CHK-001 -> settlement
    const cached = DokuService.getCachedOrder('MJA-CHK-001')!;
    cached.createdAtMs = Date.now() - 8000;
    const fbPoll = await svc.getOrderStatus('MJA-CHK-001');
    expect(statusCalls).toBe(1);
    expect(fbPoll.status).toBe('settlement');
    expect(fbPoll.source).toBe('doku_query');
  });

  it('validates /api/payments/doku/checkout-webhook signatures, guards amount spoofing, and settles idempotently', async () => {
    const mockFetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/link/MOCK-WH-1',
              token_id: 'TOK-WH-1',
            },
          },
        }),
        { status: 200 }
      )) as any;

    const svc = new DokuService(undefined, mockFetch);
    await svc.createQrisCharge({ orderId: 'MJA-CHK-WH-01', grossAmount: 45000 });

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      kiosk: {
        findUnique: async ({ where }: any) =>
          where.apiKey === 'booth-key-valid'
            ? { id: 'k1', code: 'MJA-01', name: 'Booth 1', isLocked: false }
            : null,
        findFirst: async () => null,
      },
      payment: {
        findUnique: async () => null,
        update: async () => ({}),
      },
    } as any);
    await app.register(paymentRoutes);

    const endpointPath = '/api/payments/doku/checkout-webhook';
    const ts = formatCheckoutUtcTimestamp();
    const validBody = {
      order: { invoice_number: 'MJA-CHK-WH-01', amount: 45000, currency: 'IDR' },
      transaction: { status: 'SUCCESS', date: ts, original_request_id: 'REQ-WH-99' },
      service: { id: 'QRIS' },
    };
    const rawValid = JSON.stringify(validBody);

    // 1. Tolak signature palsu (401)
    const badSigRes = await app.inject({
      method: 'POST',
      url: endpointPath,
      headers: {
        'content-type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': 'wh-bad-1',
        'request-timestamp': ts,
        signature: 'HMACSHA256=forged_invalid_sig',
      },
      payload: rawValid,
    });
    expect(badSigRes.statusCode).toBe(401);

    // 2. Tolak amount spoofing (400)
    const spoofBody = { ...validBody, order: { ...validBody.order, amount: 1000 } };
    const rawSpoof = JSON.stringify(spoofBody);
    const spoofSig = signCheckoutRequest({
      clientId: TEST_CLIENT_ID,
      requestId: 'wh-spoof-1',
      requestTimestamp: ts,
      requestTarget: endpointPath,
      body: rawSpoof,
      secretKey: TEST_SECRET_KEY,
    });
    const spoofRes = await app.inject({
      method: 'POST',
      url: endpointPath,
      headers: {
        'content-type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': 'wh-spoof-1',
        'request-timestamp': ts,
        signature: spoofSig,
      },
      payload: rawSpoof,
    });
    expect(spoofRes.statusCode).toBe(400);

    // 3. Terima webhook sah -> HTTP 200 OK & status berubah jadi settlement
    const okSig = signCheckoutRequest({
      clientId: TEST_CLIENT_ID,
      requestId: 'wh-ok-1',
      requestTimestamp: ts,
      requestTarget: endpointPath,
      body: rawValid,
      secretKey: TEST_SECRET_KEY,
    });
    const okRes = await app.inject({
      method: 'POST',
      url: endpointPath,
      headers: {
        'content-type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': 'wh-ok-1',
        'request-timestamp': ts,
        signature: okSig,
      },
      payload: rawValid,
    });
    expect(okRes.statusCode).toBe(200);
    expect(DokuService.getCachedOrder('MJA-CHK-WH-01')?.status).toBe('settlement');

    // 4. Anti-downgrade: webhook EXPIRED susulan tidak boleh menurunkan settlement
    const lateExpire = { ...validBody, transaction: { status: 'EXPIRED', date: ts } };
    const rawLate = JSON.stringify(lateExpire);
    const lateSig = signCheckoutRequest({
      clientId: TEST_CLIENT_ID,
      requestId: 'wh-late-1',
      requestTimestamp: ts,
      requestTarget: endpointPath,
      body: rawLate,
      secretKey: TEST_SECRET_KEY,
    });
    const lateRes = await app.inject({
      method: 'POST',
      url: endpointPath,
      headers: {
        'content-type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': 'wh-late-1',
        'request-timestamp': ts,
        signature: lateSig,
      },
      payload: rawLate,
    });
    expect(lateRes.statusCode).toBe(200);
    expect(DokuService.getCachedOrder('MJA-CHK-WH-01')?.status).toBe('settlement');

    // 5. Health endpoint melaporkan mode 'checkout'
    const healthRes = await app.inject({
      method: 'GET',
      url: '/api/payments/doku/health',
      headers: { 'x-booth-key': 'booth-key-valid' },
    });
    expect(healthRes.statusCode).toBe(200);
    const hJson = JSON.parse(healthRes.body);
    expect(hJson.data.mode).toBe('checkout');
    expect(hJson.data.configured).toBe(true);

    await app.close();
  });
});
