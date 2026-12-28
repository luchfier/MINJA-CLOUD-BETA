// tests/owner-onboarding-create.test.ts
// Isolated unit & Fastify route tests untuk pembuatan Mitra & Booth di Owner Portal
// (100% Mocked Prisma — ZERO koneksi ke Live Supabase Pooler)

import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { partnerRoutes } from '../src/routes/partner.routes.js';
import { kioskRoutes } from '../src/routes/kiosk.routes.js';
import { signAdminToken } from '../src/utils/auth.util.js';
import { reloadEnv } from '../src/config/env.js';

function createIsolatedPrismaMock() {
  const partners: any[] = [];
  const kiosks: any[] = [];
  const auditLogs: any[] = [];
  const admins = [{ id: 'adm-root-1', username: 'admin' }];

  return {
    state: { partners, kiosks, auditLogs },
    prisma: {
      admin: {
        findUnique: async ({ where }: any) => admins.find((a) => a.id === where.id) || null,
      },
      partner: {
        findUnique: async ({ where }: any) => {
          if (where.email) return partners.find((p) => p.email === where.email) || null;
          if (where.id) return partners.find((p) => p.id === where.id) || null;
          return null;
        },
        create: async ({ data }: any) => {
          const item = {
            id: `partner-${partners.length + 1}`,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          partners.push(item);
          return item;
        },
      },
      kiosk: {
        count: async () => kiosks.length,
        findUnique: async ({ where }: any) => {
          if (where.code) return kiosks.find((k) => k.code === where.code) || null;
          if (where.apiKey) return kiosks.find((k) => k.apiKey === where.apiKey) || null;
          if (where.id) return kiosks.find((k) => k.id === where.id) || null;
          return null;
        },
        create: async ({ data }: any) => {
          const item = {
            id: `kiosk-${kiosks.length + 1}`,
            hardwareId: null,
            printerStatus: null,
            cameraStatus: null,
            disabledPackageIds: null,
            lastHeartbeat: null,
            ipAddress: null,
            appVersion: null,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          kiosks.push(item);
          return item;
        },
        update: async ({ where, data }: any) => {
          const idx = kiosks.findIndex((k) => k.id === where.id);
          if (idx >= 0) {
            kiosks[idx] = { ...kiosks[idx], ...data, updatedAt: new Date() };
            return kiosks[idx];
          }
          return null;
        },
      },
      auditLog: {
        create: async ({ data }: any) => {
          const entry = { id: `audit-${auditLogs.length + 1}`, ...data, createdAt: new Date() };
          auditLogs.push(entry);
          return entry;
        },
      },
    } as any,
  };
}

describe('Owner Portal Partner & Booth Creation Improvements (Isolated)', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'test_jwt_secret_key_for_owner_onboarding_1234567890';
    process.env.S3_ENDPOINT = 'https://example.r2.cloudflarestorage.com';
    process.env.S3_ACCESS_KEY = 'test-r2-access';
    process.env.S3_SECRET_KEY = 'test-r2-secret';
    process.env.S3_BUCKET_NAME = 'backup';
    process.env.R2_PUBLIC_DOMAIN = 'https://tampung.minja.my.id';
    reloadEnv();
  });

  it('enforces min 6-char partner password, returns phone, and logs PARTNER_CREATED', async () => {
    const mock = createIsolatedPrismaMock();
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', mock.prisma);
    await app.register(partnerRoutes);

    const adminToken = signAdminToken('adm-root-1').token;

    // Password 4 karakter harus ditolak (400 Validation Error)
    const shortRes = await app.inject({
      method: 'POST',
      url: '/api/admin/partners',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Mitra Pendek',
        email: 'pendek@minja.my.id',
        password: '1234',
      },
    });
    expect(shortRes.statusCode).toBe(400);

    // Password >= 6 karakter sukses + audit log tercatat
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/admin/partners',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'PT Berkah Studio',
        email: 'Berkah@Minja.my.id',
        password: 'secret123',
        phone: '081234567890',
        revenueSharePct: 80,
      },
    });
    expect(okRes.statusCode).toBe(201);
    const body = JSON.parse(okRes.body);
    expect(body.success).toBe(true);
    expect(body.data.email).toBe('berkah@minja.my.id');
    expect(body.data.phone).toBe('081234567890');
    expect(body.data.revenueSharePct).toBe(80);

    expect(mock.state.auditLogs).toHaveLength(1);
    expect(mock.state.auditLogs[0].action).toBe('PARTNER_CREATED');
    expect(mock.state.auditLogs[0].adminId).toBe('adm-root-1');

    await app.close();
  });

  it('supports initial locked booth mode, returns 409 on duplicate code, hides r2Config while locked, and logs KIOSK_CREATED', async () => {
    const mock = createIsolatedPrismaMock();
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', mock.prisma);
    await app.register(kioskRoutes);

    const adminToken = signAdminToken('adm-root-1').token;

    // 1. Buat booth dalam status Terkunci / Persiapan
    const lockedRes = await app.inject({
      method: 'POST',
      url: '/api/owner/kiosks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Minja Booth Persiapan',
        location: 'Gudang Pengiriman',
        code: 'mja-prep',
        isLocked: true,
        lockReason: 'Menunggu jadwal grand opening',
      },
    });
    expect(lockedRes.statusCode).toBe(201);
    const lockedBody = JSON.parse(lockedRes.body);
    expect(lockedBody.data.code).toBe('MJA-PREP');
    expect(lockedBody.data.isLocked).toBe(true);
    expect(lockedBody.data.status).toBe('MAINTENANCE');
    expect(lockedBody.data.lockReason).toBe('Menunggu jadwal grand opening');
    expect(lockedBody.data.apiKey).toMatch(/^mja_kiosk_live_/);

    // 2. Pastikan heartbeat saat booth terkunci TIDAK membagikan r2Config
    const hbRes = await app.inject({
      method: 'POST',
      url: '/api/kiosk/heartbeat',
      headers: { 'x-booth-key': lockedBody.data.apiKey },
      payload: { status: 'ONLINE', hardwareId: 'WIN-TEST-001' },
    });
    expect(hbRes.statusCode).toBe(200);
    const hbBody = JSON.parse(hbRes.body);
    expect(hbBody.data.isLocked).toBe(true);
    expect(hbBody.data.r2Config).toBeUndefined();

    // 3. Duplicate code harus mengembalikan 409 CONFLICT (bukan 500)
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/owner/kiosks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Minja Duplikat',
        location: 'Mall X',
        code: 'MJA-PREP',
      },
    });
    expect(dupRes.statusCode).toBe(409);
    const dupBody = JSON.parse(dupRes.body);
    expect(dupBody.error.code).toBe('CONFLICT');

    // 4. Audit log KIOSK_CREATED tercatat
    expect(mock.state.auditLogs).toHaveLength(1);
    expect(mock.state.auditLogs[0].action).toBe('KIOSK_CREATED');
    expect(mock.state.auditLogs[0].details.isLocked).toBe(true);

    await app.close();
  });
});
