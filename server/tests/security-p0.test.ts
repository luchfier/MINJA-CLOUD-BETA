// tests/security-p0.test.ts
// Verifikasi regresi keamanan P0 Minja Cloud (100% offline / in-memory Prisma mock)

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { reloadEnv } from '../src/config/env.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { requireBoothAuth } from '../src/middleware/auth.middleware.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { deliveryRoutes } from '../src/routes/delivery.routes.js';
import { voucherRoutes } from '../src/routes/voucher.routes.js';
import { adminAuthRoutes } from '../src/routes/admin-auth.routes.js';
import { KioskService } from '../src/services/kiosk.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['BOOTH_API_KEY'] = 'real-booth-secret-key';
process.env['S3_ENDPOINT'] = 'https://r2.example.invalid';
process.env['S3_ACCESS_KEY'] = 'AKIA_TEST_KEY';
process.env['S3_SECRET_KEY'] = 'SUPER_SECRET_R2_KEY';

describe('Minja Cloud P0 Security Hardening', () => {
  const originalEnv = process.env['NODE_ENV'];

  afterEach(() => {
    process.env['NODE_ENV'] = originalEnv;
    reloadEnv();
  });

  describe('1. requireBoothAuth test-booth-key guard', () => {
    it('menolak test-booth-key saat NODE_ENV=production', async () => {
      process.env['NODE_ENV'] = 'production';
      reloadEnv();

      const app = Fastify();
      app.setErrorHandler(globalErrorHandler);
      app.decorate('prisma', {
        kiosk: {
          findUnique: async () => null,
          findFirst: async () => ({ id: 'k1', code: 'MJA-01', name: 'Booth 1', partnerId: null, isLocked: false }),
        },
      } as any);

      app.get('/test-booth', { preHandler: [requireBoothAuth] }, async () => ({ ok: true }));
      const res = await app.inject({
        method: 'GET',
        url: '/test-booth',
        headers: { 'x-booth-key': 'test-booth-key' },
      });

      expect(res.statusCode).toBe(401);
      await app.close();
    });

    it('mengizinkan test-booth-key hanya saat NODE_ENV=test', async () => {
      process.env['NODE_ENV'] = 'test';
      reloadEnv();

      const app = Fastify();
      app.setErrorHandler(globalErrorHandler);
      app.decorate('prisma', {
        kiosk: {
          findUnique: async () => null,
          findFirst: async () => ({ id: 'k1', code: 'MJA-01', name: 'Booth 1', partnerId: null, isLocked: false }),
        },
      } as any);

      app.get('/test-booth', { preHandler: [requireBoothAuth] }, async (req) => ({
        code: req.kiosk?.code,
      }));
      const res = await app.inject({
        method: 'GET',
        url: '/test-booth',
        headers: { 'x-booth-key': 'test-booth-key' },
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).code).toBe('MJA-01');
      await app.close();
    });
  });

  describe('2. Galeri Publik — Anti-Bypass, Exact Token/PIN, Expiry', () => {
    const futureDate = new Date(Date.now() + 24 * 3600 * 1000);
    const pastDate = new Date(Date.now() - 3600 * 1000);

    const mockGalleries = [
      {
        id: 'gal-1',
        sessionId: 'MJA-20261118-0001',
        token: '7391-abcdef1234567890abcdef12',
        expiresAt: futureDate,
        createdAt: new Date(),
        accessCount: 0,
      },
      {
        id: 'gal-2',
        sessionId: 'MJA-20261118-0002',
        token: '1234-999999999999999999999999',
        expiresAt: futureDate,
        createdAt: new Date(),
        accessCount: 0,
      },
      {
        id: 'gal-expired',
        sessionId: 'MJA-20261115-0099',
        token: '5555-expiredtoken123456789012',
        expiresAt: pastDate,
        createdAt: pastDate,
        accessCount: 0,
      },
    ];

    const makeMockPrisma = () => ({
      gallery: {
        findUnique: async ({ where }: any) => mockGalleries.find((g) => g.sessionId === where.sessionId) || null,
        findMany: async ({ where }: any) => {
          const conditions = where?.OR || [];
          return mockGalleries.filter((g) =>
            conditions.some((c: any) => {
              if (c.sessionId === g.sessionId) return true;
              if (c.sessionId?.endsWith && g.sessionId.endsWith(c.sessionId.endsWith)) return true;
              return false;
            })
          );
        },
        update: async () => ({}),
      },
    });

    it('menolak 1-digit token prefix ("7") pada getGalleryStatus & streamGalleryZip', async () => {
      process.env['NODE_ENV'] = 'test';
      reloadEnv();
      const service = new DeliveryService(makeMockPrisma() as any);

      await expect(service.getGalleryStatus('MJA-20261118-0001', '7')).rejects.toMatchObject({
        statusCode: 403,
      });
      await expect(service.streamGalleryZip('MJA-20261118-0001', '7')).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it('menolak lookup lintas sesi (nomor sesi 0001 + PIN milik 0002)', async () => {
      process.env['NODE_ENV'] = 'test';
      reloadEnv();
      const service = new DeliveryService(makeMockPrisma() as any);

      await expect(service.lookupGallery('0001', '1234')).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it('menolak download-zip tanpa token (401) & download file tanpa token (401)', async () => {
      process.env['NODE_ENV'] = 'test';
      reloadEnv();

      const app = Fastify();
      app.setErrorHandler(globalErrorHandler);
      app.decorate('prisma', makeMockPrisma() as any);
      await app.register(deliveryRoutes);

      const zipRes = await app.inject({
        method: 'GET',
        url: '/api/public/gallery/MJA-20261118-0001/download-zip',
      });
      expect(zipRes.statusCode).toBe(401);

      const fileNoTokRes = await app.inject({
        method: 'GET',
        url: '/api/public/gallery/MJA-20261118-0001/download/design_1.jpg',
      });
      expect(fileNoTokRes.statusCode).toBe(401);

      const fileShortTokRes = await app.inject({
        method: 'GET',
        url: '/api/public/gallery/MJA-20261118-0001/download/design_1.jpg?token=7',
      });
      expect(fileShortTokRes.statusCode).toBe(401);

      const fileWrongTokRes = await app.inject({
        method: 'GET',
        url: '/api/public/gallery/MJA-20261118-0001/download/design_1.jpg?token=9999',
      });
      expect(fileWrongTokRes.statusCode).toBe(403);

      const fileExpiredRes = await app.inject({
        method: 'GET',
        url: '/api/public/gallery/MJA-20261115-0099/download/design_1.jpg?token=5555-expiredtoken123456789012',
      });
      expect(fileExpiredRes.statusCode).toBe(410);

      await app.close();
    });
  });

  describe('3. Voucher Auth & Rate Limiting', () => {
    it('POST /api/vouchers/consume wajib X-Booth-Key (401 tanpa key)', async () => {
      process.env['NODE_ENV'] = 'production';
      reloadEnv();

      const app = Fastify();
      app.setErrorHandler(globalErrorHandler);
      app.decorate('prisma', {
        voucher: { findUnique: async () => null },
        kiosk: { findUnique: async () => null },
      } as any);
      await app.register(voucherRoutes);

      const res = await app.inject({
        method: 'POST',
        url: '/api/vouchers/consume',
        payload: { code: 'MINJA20' },
      });
      expect(res.statusCode).toBe(401);
      await app.close();
    });

    it('POST /api/admin/login membatasi burst via 429 Too Many Requests', async () => {
      process.env['NODE_ENV'] = 'production';
      reloadEnv();

      const app = Fastify();
      app.setErrorHandler(globalErrorHandler);
      app.decorate('prisma', {
        admin: { findFirst: async () => null, findUnique: async () => null },
      } as any);
      await app.register(adminAuthRoutes);

      let hit429 = false;
      for (let i = 0; i < 20; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/admin/login',
          payload: { username: 'admin', password: 'wrongpassword' },
        });
        if (res.statusCode === 429) {
          hit429 = true;
          break;
        }
      }
      expect(hit429).toBe(true);
      await app.close();
    });
  });

  describe('4. Heartbeat Lock Guard untuk r2Config', () => {
    it('tidak mengembalikan r2Config saat kiosk dikunci (isLocked=true)', async () => {
      process.env['NODE_ENV'] = 'production';
      reloadEnv();

      const lockedKiosk = {
        id: 'k-locked',
        code: 'MJA-02',
        name: 'Booth Terkunci',
        location: 'Mall B',
        status: 'MAINTENANCE',
        hardwareId: null,
        isLocked: true,
        lockReason: 'Pemeliharaan',
        paperRemaining: 100,
        paperRollCapacity: 400,
        disabledPackageIds: [],
        printerStatus: 'READY',
        cameraStatus: 'READY',
        appVersion: '2.0.0',
        ipAddress: '1.2.3.4',
        lastHeartbeat: new Date(),
      };

      const prismaMock = {
        kiosk: {
          findUnique: async () => lockedKiosk,
          update: async () => lockedKiosk,
        },
      };

      const kioskService = new KioskService(prismaMock as any);
      const res = await kioskService.processHeartbeat('valid-key', { status: 'ONLINE' }, '1.2.3.4');

      expect(res.isLocked).toBe(true);
      expect(res.r2Config).toBeUndefined();
    });
  });
});
