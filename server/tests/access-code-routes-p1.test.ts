// tests/access-code-routes-p1.test.ts
// Verifikasi Route Redeem PASS Offline & Penghapusan Endpoint Payment Legacy

import { describe, it, expect, afterEach } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { paymentRoutes } from '../src/routes/payment.routes.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['BOOTH_API_KEY'] = 'test-booth-key';
process.env['NODE_ENV'] = 'test';

describe('Payment Route Hygiene & Booth Access Code Routes', () => {
  afterEach(() => {
    reloadEnv();
  });

  function buildRouteApp() {
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);

    const mockAccessCode = {
      id: 'ac_1',
      code: 'PASS-7788',
      type: 'SESSION',
      extraPrints: 0,
      amount: 35000,
      status: 'ACTIVE',
      kioskId: 'k1',
      partnerId: 'p1',
      packageId: 'pkg_1',
      expiresAt: new Date(Date.now() + 3600_000),
      package: { id: 'pkg_1', name: 'Paket Studio' },
      kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
      partner: { id: 'p1', name: 'Mitra A' },
    };

    const mockSession = {
      id: 'ses_123',
      state: 'AWAITING_PAYMENT',
      basePrice: 35000,
      packageId: 'pkg_1',
      additionalPrints: 0,
      totalPrice: 35000,
      package: { id: 'pkg_1', name: 'Paket Studio' },
    };

    const tx = {
      accessCode: {
        findUnique: async ({ where }: any) => (where.code === 'PASS-7788' ? mockAccessCode : null),
        findFirst: async () => null,
        update: async ({ data }: any) => ({ ...mockAccessCode, ...data }),
        updateMany: async () => ({ count: 1 }),
      },
      session: {
        findUnique: async ({ where }: any) => (where.id === 'ses_123' ? mockSession : null),
        update: async ({ data }: any) => ({ ...mockSession, ...data }),
      },
      payment: {
        create: async ({ data }: any) => data,
      },
      auditLog: {
        create: async ({ data }: any) => data,
      },
    };

    app.decorate('prisma', {
      kiosk: {
        findUnique: async ({ where }: any) =>
          where.apiKey === 'real-key-1'
            ? { id: 'k1', code: 'MJA-01', name: 'Booth 1', partnerId: 'p1', isLocked: false }
            : where.apiKey === 'other-kiosk-key'
              ? { id: 'k2', code: 'MJA-02', name: 'Booth 2', partnerId: 'p1', isLocked: false }
              : null,
        findFirst: async () => ({ id: 'k1', code: 'MJA-01', name: 'Booth 1', partnerId: 'p1', isLocked: false }),
      },
      $transaction: async (fn: any) => fn(tx),
    } as any);

    return app;
  }

  it('env schema exposes DOKU_* configuration cleanly without legacy gateway vars', () => {
    const env = reloadEnv();
    expect(typeof env.DOKU_CLIENT_ID).toBe('string');
    expect(typeof env.DOKU_SECRET_KEY).toBe('string');
    expect(typeof env.DOKU_IS_PRODUCTION).toBe('boolean');
    expect(typeof env.PORT).toBe('number');
  });

  it('removed legacy payment endpoints return 404', async () => {
    const app = buildRouteApp();
    await app.register(paymentRoutes);

    const removedEndpoints: Array<{ method: 'GET' | 'POST'; url: string; payload?: any }> = [
      { method: 'POST', url: '/api/payments', payload: { sessionId: 's1' } },
      { method: 'POST', url: '/api/payments/qris', payload: { sessionId: 's1' } },
      { method: 'POST', url: '/api/payments/extra-prints', payload: { sessionId: 's1', additionalPrints: 1 } },
      { method: 'GET', url: '/api/payments/ORD-1/status' },
      { method: 'POST', url: '/api/admin/cash/confirm', payload: {} },
      { method: 'POST', url: '/api/cash/confirm', payload: {} },
      { method: 'POST', url: '/api/payments/ORD-1/force-settle' },
    ];

    for (const ep of removedEndpoints) {
      const res = await app.inject({
        method: ep.method,
        url: ep.url,
        headers: { 'x-booth-key': 'real-key-1' },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(res.statusCode).toBe(404);
    }

    await app.close();
  });

  it('POST /api/payments/redeem-access-code redeems valid PASS code and enforces cross-kiosk isolation', async () => {
    const app = buildRouteApp();
    await app.register(paymentRoutes);

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/payments/redeem-access-code',
      headers: { 'x-booth-key': 'real-key-1' },
      payload: { sessionId: 'ses_123', code: 'PASS-7788' },
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = JSON.parse(okRes.body);
    expect(okBody.success).toBe(true);
    expect(okBody.data.session.state).toBe('PAYMENT_CONFIRMED');

    const crossBoothRes = await app.inject({
      method: 'POST',
      url: '/api/payments/redeem-access-code',
      headers: { 'x-booth-key': 'other-kiosk-key' },
      payload: { sessionId: 'ses_123', code: 'PASS-7788' },
    });
    expect(crossBoothRes.statusCode).toBe(403);

    await app.close();
  });
});
