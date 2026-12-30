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
  mapCheckoutTransactionStatus,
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
        expect(parsed.order.language).toBe('ID');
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

  it('maps ORDER_EXPIRED to expire and REFUNDED to cancel', () => {
    expect(mapCheckoutTransactionStatus('ORDER_EXPIRED')).toBe('expire');
    expect(mapCheckoutTransactionStatus('order_expired')).toBe('expire');
    expect(mapCheckoutTransactionStatus('REFUNDED')).toBe('cancel');
    expect(mapCheckoutTransactionStatus('refunded')).toBe('cancel');
  });

  it('does not truncate string data.message errors, appends Sandbox QRIS hint, and extracts array data.message[0]', async () => {
    const strErrSvc = new DokuService(undefined, (async () =>
      new Response(JSON.stringify({ message: 'Channel QRIS is unavailable in sandbox' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })) as any);
    const strRes = await strErrSvc.createQrisCharge({ orderId: 'MJA-ERR-STR', grossAmount: 15000 });
    expect(strRes.success).toBe(false);
    expect(strRes.error).toContain('Channel QRIS is unavailable in sandbox');
    expect(strRes.error).toContain('DOKU Sandbox tidak mendukung channel QRIS');

    const arrErrSvc = new DokuService(undefined, (async () =>
      new Response(JSON.stringify({ message: ['Invalid invoice_number format'] }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })) as any);
    const arrRes = await arrErrSvc.createQrisCharge({ orderId: 'MJA-ERR-ARR', grossAmount: 15000 });
    expect(arrRes.success).toBe(false);
    expect(arrRes.error).toContain('Invalid invoice_number format');
    expect(arrRes.error).toContain('DOKU Sandbox tidak mendukung channel QRIS');
  });

  it('rejects < 100 IDR amounts without calling DOKU and truncates customer.id to 50 chars with min 5m due date', async () => {
    let fetchCalls = 0;
    let capturedBody: any = null;
    const mockFetch: typeof fetch = (async (_input: any, init?: any) => {
      fetchCalls++;
      capturedBody = JSON.parse(String(init?.body || '{}'));
      const twoMinLater = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      return new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/link/MOCK-50-CHAR',
              token_id: 'TOK-50',
              expired_datetime: twoMinLater,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    const svc = new DokuService(undefined, mockFetch);

    // Nominal < 100 harus ditolak tanpa memanggil DOKU
    const lowRes = await svc.createQrisCharge({ orderId: 'MJA-LOW-99', grossAmount: 99 });
    expect(lowRes.success).toBe(false);
    expect(lowRes.error).toBe('Nominal minimal pembayaran DOKU Checkout adalah Rp 100.');
    expect(fetchCalls).toBe(0);

    // customer.id dipotong ke max 50 karakter, payment_due_date minimal 5 menit, dan expired_datetime valid dipakai
    const longSessionId = 'S'.repeat(75);
    const okRes = await svc.createQrisCharge({
      orderId: 'MJA-CUST-50',
      grossAmount: 10000,
      sessionId: longSessionId,
      validitySeconds: 60,
    });
    expect(okRes.success).toBe(true);
    expect(fetchCalls).toBe(1);
    expect(capturedBody.customer.id.length).toBe(50);
    expect(capturedBody.payment.payment_due_date).toBe(5);
    const expiryDeltaMs = Date.parse(okRes.expiryTime!) - Date.now();
    expect(expiryDeltaMs).toBeGreaterThan(60 * 1000);
    expect(expiryDeltaMs).toBeLessThan(4 * 60 * 1000);

    // expired_datetime yang tidak parseable harus fallback ke expired_date yang valid
    const fallbackExpSvc = new DokuService(undefined, (async () =>
      new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/link/MOCK-FALLBACK-EXP',
              token_id: 'TOK-FB-EXP',
              expired_datetime: 'not-a-valid-date',
              expired_date: new Date(Date.now() + 3 * 60 * 1000).toISOString(),
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as any);
    const fbExpRes = await fallbackExpSvc.createQrisCharge({
      orderId: 'MJA-EXP-FB',
      grossAmount: 12000,
      validitySeconds: 60,
    });
    expect(fbExpRes.success).toBe(true);
    const fbExpDeltaMs = Date.parse(fbExpRes.expiryTime!) - Date.now();
    expect(fbExpDeltaMs).toBeGreaterThan(2 * 60 * 1000);
    expect(fbExpDeltaMs).toBeLessThan(4 * 60 * 1000);

    // expired_datetime terlalu dekat (<= 60s) harus diabaikan dan memakai default dueMinutes (5m)
    const tooCloseExpSvc = new DokuService(undefined, (async () =>
      new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/link/MOCK-CLOSE-EXP',
              token_id: 'TOK-CLOSE-EXP',
              expired_datetime: new Date(Date.now() + 20 * 1000).toISOString(),
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as any);
    const closeExpRes = await tooCloseExpSvc.createQrisCharge({
      orderId: 'MJA-EXP-CLOSE',
      grossAmount: 12000,
      validitySeconds: 60,
    });
    expect(closeExpRes.success).toBe(true);
    const closeExpDeltaMs = Date.parse(closeExpRes.expiryTime!) - Date.now();
    expect(closeExpDeltaMs).toBeGreaterThan(4 * 60 * 1000);

    // expired_datetime yang terlalu jauh (> dueMinutes + 5 menit) harus di-clamp
    const farFutureSvc = new DokuService(undefined, (async () =>
      new Response(
        JSON.stringify({
          response: {
            payment: {
              url: 'https://sandbox.doku.com/checkout/link/MOCK-CLAMP',
              token_id: 'TOK-CLAMP',
              expired_date: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as any);
    const clampedRes = await farFutureSvc.createQrisCharge({
      orderId: 'MJA-CLAMP-01',
      grossAmount: 12000,
      validitySeconds: 60,
    });
    expect(clampedRes.success).toBe(true);
    const clampedDeltaMs = Date.parse(clampedRes.expiryTime!) - Date.now();
    expect(clampedDeltaMs).toBeLessThanOrEqual(10 * 60 * 1000 + 2000);
    expect(clampedDeltaMs).toBeGreaterThan(9 * 60 * 1000);
  });

  it('validates sessionId max(80) and grossAmount min(100) on POST /api/payments/doku/qris/charge', async () => {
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
      payment: { findUnique: async () => null },
      session: { findUnique: async () => null },
    } as any);
    await app.register(paymentRoutes);

    const tooLongRes = await app.inject({
      method: 'POST',
      url: '/api/payments/doku/qris/charge',
      headers: { 'x-booth-key': 'booth-key-valid' },
      payload: {
        orderId: 'MJA-ZOD-81',
        grossAmount: 15000,
        sessionId: 'x'.repeat(81),
      },
    });
    expect(tooLongRes.statusCode).toBe(400);

    const lowAmountRes = await app.inject({
      method: 'POST',
      url: '/api/payments/doku/qris/charge',
      headers: { 'x-booth-key': 'booth-key-valid' },
      payload: {
        orderId: 'MJA-ZOD-50',
        grossAmount: 50,
      },
    });
    expect(lowAmountRes.statusCode).toBe(400);
    await app.close();
  });

  it('returns cached active pending charge idempotently without duplicate DOKU requests (Checkout & SNAP)', async () => {
    let checkoutCalls = 0;
    const checkoutSvc = new DokuService(undefined, (async () => {
      checkoutCalls++;
      return new Response(
        JSON.stringify({
          response: {
            payment: {
              url: `https://sandbox.doku.com/checkout/link/MOCK-IDEM-${checkoutCalls}`,
              token_id: `TOK-IDEM-${checkoutCalls}`,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any);

    const first = await checkoutSvc.createQrisCharge({
      orderId: 'MJA-IDEM-CHK',
      grossAmount: 25000,
      kioskId: 'kiosk-1',
      validitySeconds: 180,
    });
    const second = await checkoutSvc.createQrisCharge({
      orderId: 'MJA-IDEM-CHK',
      grossAmount: 25000,
      kioskId: 'kiosk-1',
      validitySeconds: 180,
    });
    expect(checkoutCalls).toBe(1);
    expect(second).toEqual(first);
    expect(second.mode).toBe('checkout');
    expect(second.paymentUrl).toBe('https://sandbox.doku.com/checkout/link/MOCK-IDEM-1');

    // Cross-booth hijack pada cached pending order tetap harus ditolak 403
    await expect(
      checkoutSvc.createQrisCharge({
        orderId: 'MJA-IDEM-CHK',
        grossAmount: 25000,
        kioskId: 'kiosk-2',
        validitySeconds: 180,
      })
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(checkoutCalls).toBe(1);

    // Jika nominal berubah -> tidak boleh memakai cache lama
    const differentAmount = await checkoutSvc.createQrisCharge({
      orderId: 'MJA-IDEM-CHK',
      grossAmount: 30000,
      validitySeconds: 180,
    });
    expect(checkoutCalls).toBe(2);
    expect(differentAmount.paymentUrl).toBe('https://sandbox.doku.com/checkout/link/MOCK-IDEM-2');

    // Jika sisa waktu <= 15 detik -> buat tagihan baru
    const cached = DokuService.getCachedOrder('MJA-IDEM-CHK')!;
    cached.expiryTimeMs = Date.now() + 10_000;
    const nearExpiry = await checkoutSvc.createQrisCharge({
      orderId: 'MJA-IDEM-CHK',
      grossAmount: 30000,
      validitySeconds: 180,
    });
    expect(checkoutCalls).toBe(3);
    expect(nearExpiry.paymentUrl).toBe('https://sandbox.doku.com/checkout/link/MOCK-IDEM-3');

    // Uji SNAP mode idempotency
    const prevMode = process.env['DOKU_MODE'];
    const prevMid = process.env['DOKU_MERCHANT_ID'];
    const prevKey = process.env['DOKU_PRIVATE_KEY'];
    process.env['DOKU_MODE'] = 'snap';
    process.env['DOKU_MERCHANT_ID'] = TEST_MERCHANT_ID;
    process.env['DOKU_PRIVATE_KEY'] = TEST_PRIVATE_PEM;
    reloadEnv();
    try {
      let qrCalls = 0;
      const snapSvc = new DokuService(undefined, (async (input: any) => {
        const url = String(input);
        if (url.includes('/access-token/b2b')) {
          return new Response(JSON.stringify({ accessToken: 'tok_idem_snap', expiresIn: '900' }), { status: 200 });
        }
        qrCalls++;
        return new Response(
          JSON.stringify({
            responseCode: '2004700',
            referenceNo: `DK-IDEM-${qrCalls}`,
            qrContent: `000201010212IDEM${qrCalls}`,
          }),
          { status: 200 }
        );
      }) as any);

      const s1 = await snapSvc.createQrisCharge({ orderId: 'MJA-IDEM-SNAP', grossAmount: 20000 });
      const s2 = await snapSvc.createQrisCharge({ orderId: 'MJA-IDEM-SNAP', grossAmount: 20000 });
      expect(qrCalls).toBe(1);
      expect(s2).toEqual(s1);
      expect(s2.mode).toBe('snap');
      expect(s2.qrString).toBe('000201010212IDEM1');
      expect(s2.paymentUrl).toBeUndefined();
    } finally {
      if (prevMode === undefined) delete process.env['DOKU_MODE'];
      else process.env['DOKU_MODE'] = prevMode;
      if (prevMid === undefined) delete process.env['DOKU_MERCHANT_ID'];
      else process.env['DOKU_MERCHANT_ID'] = prevMid;
      if (prevKey === undefined) delete process.env['DOKU_PRIVATE_KEY'];
      else process.env['DOKU_PRIVATE_KEY'] = prevKey;
      reloadEnv();
    }
  });

  it('appends actionable Sandbox QRIS note in testConnection only when QRIS is the sole Checkout method in Sandbox', async () => {
    const ok404Fetch: typeof fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Order not found' } }), { status: 404 })) as any;

    const svcOnlyQris = new DokuService(undefined, ok404Fetch);
    const resOnlyQris = await svcOnlyQris.testConnection();
    expect(resOnlyQris.success).toBe(true);
    expect(resOnlyQris.message).toContain(
      '(Catatan: QRIS DOKU hanya tersedia di Production; untuk uji Sandbox tambahkan channel VA/e-Wallet atau aktifkan Production.)'
    );

    const prevMethods = process.env['DOKU_CHECKOUT_METHODS'];
    process.env['DOKU_CHECKOUT_METHODS'] = 'QRIS,VIRTUAL_ACCOUNT_BCA';
    reloadEnv();
    try {
      const svcMulti = new DokuService(undefined, ok404Fetch);
      const resMulti = await svcMulti.testConnection();
      expect(resMulti.success).toBe(true);
      expect(resMulti.message).not.toContain('Catatan: QRIS DOKU hanya tersedia di Production');
    } finally {
      if (prevMethods === undefined) delete process.env['DOKU_CHECKOUT_METHODS'];
      else process.env['DOKU_CHECKOUT_METHODS'] = prevMethods;
      reloadEnv();
    }

    const prevProd = process.env['DOKU_IS_PRODUCTION'];
    process.env['DOKU_IS_PRODUCTION'] = 'true';
    reloadEnv();
    try {
      const svcProd = new DokuService(undefined, ok404Fetch);
      const resProd = await svcProd.testConnection();
      expect(resProd.success).toBe(true);
      expect(resProd.isProduction).toBe(true);
      expect(resProd.message).not.toContain('Catatan: QRIS DOKU hanya tersedia di Production');
    } finally {
      if (prevProd === undefined) delete process.env['DOKU_IS_PRODUCTION'];
      else process.env['DOKU_IS_PRODUCTION'] = prevProd;
      reloadEnv();
    }
  });
});
