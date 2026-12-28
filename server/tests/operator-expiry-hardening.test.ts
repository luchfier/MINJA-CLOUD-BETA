// tests/operator-expiry-hardening.test.ts
// Verifikasi perbaikan sistem Kadaluarsa Galeri (3 celah) & Portal Operator Kasir (6 cacat) — 100% Offline

import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { SettingsService } from '../src/services/settings.service.js';
import { OperatorService } from '../src/services/operator.service.js';
import { KioskService } from '../src/services/kiosk.service.js';
import { registerBoothCacheInvalidator } from '../src/middleware/auth.middleware.js';
import { operatorRoutes } from '../src/routes/operator.routes.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { signCustomToken } from '../src/utils/auth.util.js';

process.env['DATABASE_URL'] = 'postgresql://test:test@localhost:5432/minja_test';
process.env['DIRECT_URL'] = 'postgresql://test:test@localhost:5432/minja_test';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
process.env['GALLERY_BASE_URL'] = 'https://gallery.minja.my.id';
reloadEnv();

describe('Gallery Expiration & Operator Hardening (100% Offline)', () => {
  beforeEach(() => {
    reloadEnv();
    SettingsService.clearCache();
  });

  // =========================================================================
  // A. SISTEM KADALUARSA GALERI
  // =========================================================================

  it('1. getOrCreateGallery menghormati Settings.retentionHours (bukan hardcode 48 jam)', async () => {
    let createdGalleryData: any = null;
    let createdSessionData: any = null;

    const svc = new DeliveryService(
      {
        settings: {
          findFirst: async () => ({
            boothName: 'Studio Retensi 24J',
            studioAddress: 'Jl. Uji 1',
            galleryEnabled: true,
            emailDeliveryEnabled: true,
            livePhotoEnabled: true,
            retentionHours: 24,
          }),
        },
        gallery: {
          findUnique: async () => null,
          create: async ({ data }: any) => {
            createdGalleryData = data;
            return {
              id: 'gal-ret-24',
              sessionId: data.sessionId,
              token: data.token,
              expiresAt: data.expiresAt,
              accessCount: 0,
            };
          },
        },
        session: {
          findUnique: async () => null,
          create: async ({ data }: any) => {
            createdSessionData = data;
            return data;
          },
        },
      } as any,
      { isCloudStorageActive: () => false } as any
    );

    const before = Date.now();
    await svc.getOrCreateGallery('MJA-20261229-0001');

    const galHours = (new Date(createdGalleryData.expiresAt).getTime() - before) / (3600 * 1000);
    const sessHours = (new Date(createdSessionData.expiresAt).getTime() - before) / (3600 * 1000);
    expect(galHours).toBeGreaterThan(23.9);
    expect(galHours).toBeLessThan(24.1);
    expect(sessHours).toBeGreaterThan(23.9);
    expect(sessHours).toBeLessThan(24.1);
  });

  it('2. getOrCreateGallery menolak 410 GALLERY_EXPIRED (anti-zombie) saat Gallery sudah dihapus cleanup tapi Session sudah expired', async () => {
    const expiredAt = new Date(Date.now() - 5 * 3600 * 1000);
    const createSpy = vi.fn();

    const svc = new DeliveryService(
      {
        settings: { findFirst: async () => ({ boothName: 'Studio', retentionHours: 48 }) },
        gallery: {
          findUnique: async () => null,
          create: createSpy,
        },
        session: {
          findUnique: async () => ({
            id: 'MJA-20261225-0009',
            kioskId: 'k-1',
            expiresAt: expiredAt,
          }),
        },
      } as any,
      { isCloudStorageActive: () => false } as any
    );

    await expect(svc.getOrCreateGallery('MJA-20261225-0009')).rejects.toMatchObject({
      statusCode: 410,
      code: 'GALLERY_EXPIRED',
    });
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('3. sendEmailNotification menolak 410 GALLERY_EXPIRED bila galeri sudah melewati expiresAt', async () => {
    const expiredAt = new Date(Date.now() - 60 * 60 * 1000);
    const sendMailSpy = vi.fn();

    const svc = new DeliveryService(
      {
        settings: {
          findFirst: async () => ({
            boothName: 'Studio',
            emailDeliveryEnabled: true,
            galleryEnabled: true,
            retentionHours: 48,
          }),
        },
        gallery: {
          findUnique: async () => ({
            id: 'gal-old-1',
            sessionId: 'MJA-20261225-0010',
            token: '1234-abcdef1234567890abcdef12',
            expiresAt: expiredAt,
            accessCount: 2,
            session: { kioskId: 'k-1' },
          }),
        },
      } as any,
      { isCloudStorageActive: () => false } as any,
      { sendGalleryNotification: sendMailSpy } as any
    );

    await expect(
      svc.sendEmailNotification('MJA-20261225-0010', 'customer@example.com')
    ).rejects.toMatchObject({
      statusCode: 410,
      code: 'GALLERY_EXPIRED',
    });
    expect(sendMailSpy).not.toHaveBeenCalled();
  });

  it('4. getGalleryStatus mengembalikan status expired (bukan 404) pasca baris Gallery dihapus worker cleanup', async () => {
    const expiredAt = new Date(Date.now() - 12 * 3600 * 1000);
    const createdAt = new Date(Date.now() - 60 * 3600 * 1000);

    const svc = new DeliveryService(
      {
        settings: { findFirst: async () => ({ galleryEnabled: true, studioAddress: 'Studio Mall A' }) },
        gallery: {
          findUnique: async () => null,
        },
        session: {
          findUnique: async () => ({
            id: 'MJA-20261224-0077',
            expiresAt: expiredAt,
            createdAt,
            kiosk: { location: 'Mall Grand Lt. 2' },
          }),
        },
      } as any,
      { isCloudStorageActive: () => false } as any
    );

    const status = await svc.getGalleryStatus('MJA-20261224-0077', '4321-deadbeef12345678');
    expect(status.status).toBe('expired');
    expect(status.sessionCode).toBe('0077');
    expect(status.token).toBe('');
    expect(status.studioAddress).toBe('Mall Grand Lt. 2');
  });

  // =========================================================================
  // B. PORTAL OPERATOR KASIR
  // =========================================================================

  it('5. revokeOperatorPass bersifat atomic: melempar 409 CONFLICT bila PASS baru saja diklaim booth (count=0)', async () => {
    const auditSpy = vi.fn();
    const future = new Date(Date.now() + 3600 * 1000);

    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({ id: 'op-1', name: 'Kasir Race', username: 'kasirrace' }),
      },
      accessCode: {
        findFirst: async () => ({
          id: 'pass-race-1',
          code: 'PASS-5566',
          amount: 35000,
          status: 'ACTIVE',
          customerNote: null,
          expiresAt: future,
        }),
        updateMany: async () => ({ count: 0 }),
      },
      auditLog: {
        create: auditSpy,
      },
    } as any);

    await expect(
      svc.revokeOperatorPass('op-1', 'pass-race-1', 'Salah nominal', '127.0.0.1')
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'CONFLICT',
    });
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('6. updateOperatorPaper & reprintSession meng-invalidasi booth cache + reprint mencatat AuditLog', async () => {
    const invalidatedKiosks: string[] = [];
    registerBoothCacheInvalidator((filter) => {
      if (filter?.kioskId) invalidatedKiosks.push(filter.kioskId);
    });

    const auditEvents: any[] = [];
    const prismaMock = {
      operator: {
        findUnique: async () => ({
          id: 'op-cache',
          name: 'Kasir Cache',
          username: 'kasircache',
          partnerId: 'p-1',
          kioskId: 'k-cache-1',
          kiosk: {
            id: 'k-cache-1',
            code: 'BTH-99',
            name: 'Booth Cache',
            paperRemaining: 100,
            paperRollCapacity: 400,
            disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
          },
        }),
      },
      kiosk: {
        findUnique: async () => ({
          id: 'k-cache-1',
          paperRemaining: 350,
          disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
        }),
        update: async ({ data }: any) => ({
          id: 'k-cache-1',
          code: 'BTH-99',
          name: 'Booth Cache',
          paperRemaining: data.paperRemaining,
          paperRollCapacity: 400,
        }),
      },
      session: {
        findFirst: async () => ({
          id: 'sess-audit-1',
          kioskId: 'k-cache-1',
          photos: [{ storageUrl: 'https://tampung.minja.my.id/sess-audit-1/design_1.jpg' }],
        }),
      },
      auditLog: {
        create: async ({ data }: any) => {
          auditEvents.push(data);
          return { id: 'aud-rep-1', ...data };
        },
      },
    };

    const storageMock = {
      isCloudStorageActive: () => true,
      getPublicDomain: () => 'https://tampung.minja.my.id',
      getEndpoint: () => 'https://r2.example.invalid',
      getBucketName: () => 'minjaphotobooth',
      getPresignedDownloadUrl: vi.fn(async (key: string) => `https://signed.r2.local/${key}?X-Amz-Signature=ok`),
    };

    const svc = new OperatorService(prismaMock as any, storageMock as any);

    await svc.updateOperatorPaper('op-cache', 350);
    expect(invalidatedKiosks).toContain('k-cache-1');

    await svc.reprintSession('op-cache', 'sess-audit-1', 2, 'Paper jam', '10.0.0.5');
    const commands = KioskService.popPrintCommands('k-cache-1');
    expect(commands).toHaveLength(1);
    expect(commands[0].layoutImageUrl).toBe('https://signed.r2.local/sess-audit-1/design_1.jpg?X-Amz-Signature=ok');
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0].action).toBe('OPERATOR_REPRINT_SESSION');
    expect(auditEvents[0].ipAddress).toBe('10.0.0.5');
    expect(auditEvents[0].details.copies).toBe(2);
    expect(invalidatedKiosks.filter((id) => id === 'k-cache-1').length).toBeGreaterThanOrEqual(2);
  });

  it('7. getRecentSessions menandatangani thumbnail foto R2 saat R2 privat aktif', async () => {
    const now = new Date();
    const storageMock = {
      isCloudStorageActive: () => true,
      getPublicDomain: () => 'https://tampung.minja.my.id',
      getEndpoint: () => 'https://r2.example.invalid',
      getBucketName: () => 'minjaphotobooth',
      getPresignedDownloadUrl: vi.fn(async (key: string) => `https://signed.r2.local/${key}?sig=123`),
    };

    const svc = new OperatorService(
      {
        operator: { findUnique: async () => ({ id: 'op-1', partnerId: 'p-1', kioskId: 'k-1' }) },
        session: {
          findMany: async () => [
            {
              id: 'sess-priv-1',
              totalPrice: 35000,
              basePrice: 35000,
              totalPrints: 1,
              photosPrinted: 1,
              createdAt: now,
              kiosk: { id: 'k-1', code: 'MJA-01', name: 'Booth 1' },
              package: { id: 'pkg-1', name: 'Basic' },
              payments: [],
              accessCode: null,
              photos: [{ id: 'ph-1', storageUrl: 'https://tampung.minja.my.id/sess-priv-1/design_1.jpg' }],
              gallery: { token: '1122-tok', expiresAt: new Date(now.getTime() + 3600 * 1000) },
              deliveryJobs: [],
            },
          ],
        },
      } as any,
      storageMock as any
    );

    const rows = await svc.getRecentSessions('op-1', 10);
    expect(rows).toHaveLength(1);
    expect(rows[0].printPreviewUrl).toBe('https://signed.r2.local/sess-priv-1/design_1.jpg?sig=123');
    expect(storageMock.getPresignedDownloadUrl).toHaveBeenCalledWith('sess-priv-1/design_1.jpg', 1800);
  });

  it('8. resendSessionEmail menolak 503 bila Owner menonaktifkan emailDeliveryEnabled secara global', async () => {
    const svc = new OperatorService({
      settings: {
        findFirst: async () => ({
          boothName: 'Studio',
          studioAddress: 'Studio',
          galleryEnabled: true,
          emailDeliveryEnabled: false,
          livePhotoEnabled: true,
          retentionHours: 48,
        }),
      },
    } as any);

    await expect(
      svc.resendSessionEmail('op-1', 'sess-1', 'buyer@example.com')
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'EMAIL_DELIVERY_FAILED',
    });
  });

  it('9. Rute operator menolak nominal PASS > Rp 10.000.000 & catatan > 200 karakter', async () => {
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      operator: {
        findUnique: async () => ({
          id: 'op-route-1',
          isActive: true,
          kioskId: 'k-1',
          partnerId: 'p-1',
          partner: { isActive: true },
        }),
      },
    } as any);
    await app.register(operatorRoutes);

    const { token } = signCustomToken({
      sub: 'op-route-1',
      role: 'operator',
      partnerId: 'p-1',
      kioskId: 'k-1',
    });

    try {
      const resAmount = await app.inject({
        method: 'POST',
        url: '/api/operator/generate-pass',
        headers: { authorization: `Bearer ${token}` },
        payload: { amount: 99_000_000, type: 'SESSION' },
      });
      expect(resAmount.statusCode).toBe(400);

      const resNote = await app.inject({
        method: 'POST',
        url: '/api/operator/generate-pass',
        headers: { authorization: `Bearer ${token}` },
        payload: { amount: 35000, customerNote: 'A'.repeat(250) },
      });
      expect(resNote.statusCode).toBe(400);

      const resReprintReason = await app.inject({
        method: 'POST',
        url: '/api/operator/reprint-session',
        headers: { authorization: `Bearer ${token}` },
        payload: { sessionId: 'sess-1', copies: 1, reason: 'R'.repeat(250) },
      });
      expect(resReprintReason.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
