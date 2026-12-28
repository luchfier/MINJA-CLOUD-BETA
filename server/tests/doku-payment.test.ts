// tests/doku-payment.test.ts
// Automated Unit & Route Tests untuk DOKU SNAP BI Direct QRIS (100% terisolasi, 0 hit live Supabase / live DOKU)

import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import {
  DokuService,
  formatSnapAmount,
  formatSnapWibTimestamp,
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
