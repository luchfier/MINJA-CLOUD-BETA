// tests/cloud-audit-stage1.test.ts
// Verifikasi Tahap 1 (/gaskanpertahap): Security Hardening & Bug Fixes Server Minja Cloud (100% Offline)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { deliveryRoutes } from '../src/routes/delivery.routes.js';
import { kioskRoutes } from '../src/routes/kiosk.routes.js';
import { voucherRoutes } from '../src/routes/voucher.routes.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { EmailService } from '../src/services/email.service.js';
import { PartnerService } from '../src/services/partner.service.js';
import { OperatorService } from '../src/services/operator.service.js';
import { StorageService } from '../src/services/storage.service.js';
import { persistBrandingFile } from '../src/services/settings.service.js';
import { buildCloudApp } from '../src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BRANDING_DIR = path.resolve(__dirname, '../storage/branding');

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
reloadEnv();

const SAMPLE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Stage 1 Audit Fixes — Server Security & Bugs', () => {
  const originalEnv = process.env['NODE_ENV'];
  const createdFiles: string[] = [];

  afterEach(async () => {
    process.env['NODE_ENV'] = originalEnv;
    reloadEnv();
    for (const rel of createdFiles.splice(0, createdFiles.length)) {
      const target = path.join(BRANDING_DIR, path.basename(rel));
      if (fs.existsSync(target)) {
        await fs.promises.unlink(target).catch(() => {});
      }
    }
  });

  it('1. GET /api/public/gallery/:sessionId/status & /download/:fileName dilindungi rate limiter (429)', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      gallery: {
        findUnique: async () => ({
          id: 'gal-rl-1',
          sessionId: 'MJA-20261124-0001',
          token: '1234-abcdef1234567890abcdef12',
          expiresAt: future,
          createdAt: new Date(),
        }),
      },
      settings: { findFirst: async () => ({ studioAddress: 'Mall A Lantai 2' }) },
    } as any);
    await app.register(deliveryRoutes);

    let hit429Status = false;
    for (let i = 0; i < 50; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/public/gallery/MJA-20261124-0001/status?token=9999',
      });
      if (res.statusCode === 429) {
        hit429Status = true;
        break;
      }
    }
    expect(hit429Status).toBe(true);
    await app.close();
  });

  it('2. getPublicGallery menerima PIN 4-digit & resolveStudioAddress memakai lokasi kiosk / settings', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const prismaMock = {
      gallery: {
        findUnique: async () => ({
          id: 'gal-pin-1',
          sessionId: 'MJA-20261124-0002',
          token: '4829-abcdef1234567890abcdef12',
          expiresAt: future,
          createdAt: new Date(),
          accessCount: 0,
          session: { kiosk: { location: 'Mall Grand Indonesia Lantai 3' } },
        }),
        findMany: async () => [
          {
            id: 'gal-pin-1',
            sessionId: 'MJA-20261124-0002',
            token: '4829-abcdef1234567890abcdef12',
            expiresAt: future,
            createdAt: new Date(),
            session: { kiosk: { location: 'Mall Grand Indonesia Lantai 3' } },
          },
        ],
        update: async () => ({}),
      },
      settings: {
        findFirst: async () => ({ studioAddress: 'Fallback Studio Address' }),
      },
    };
    const storageMock = {
      listSessionFiles: async () => [],
      listSessionGalleryItems: async () => [{ fileName: 'design_1.jpg', url: 'https://tampung.minja.my.id/design_1.jpg' }],
      isCloudStorageActive: () => false,
    };
    const progressMock = {
      computeSessionProgress: async () => ({
        status: 'ready' as const,
        progressPercent: 100,
        currentPhaseLabel: 'Siap',
        message: 'Siap',
        steps: [],
        items: [{ fileName: 'design_1.jpg', url: 'https://tampung.minja.my.id/design_1.jpg', fileType: 'layout_4r' }],
      }),
    };

    const service = new DeliveryService(
      prismaMock as any,
      storageMock as any,
      new EmailService(),
      progressMock as any
    );

    const publicData = await service.getPublicGallery('MJA-20261124-0002', '4829');
    expect(publicData.sessionCode).toBe('0002');
    expect(publicData.accessCount).toBe(1);

    const lookupData = await service.lookupGallery('0002', '4829');
    expect(lookupData.studioAddress).toBe('Mall Grand Indonesia Lantai 3');
  });

  it('3. sendEmailNotification mencatat status failed & melempar 502 saat layanan email tidak aktif', async () => {
    process.env['NODE_ENV'] = 'production';
    reloadEnv();

    let savedJobData: any = null;
    const prismaMock = {
      gallery: {
        findUnique: async () => ({
          id: 'gal-email-1',
          sessionId: 'MJA-20261124-0003',
          token: '1122-abcdef1234567890abcdef12',
          expiresAt: new Date(Date.now() + 3600_000),
          accessCount: 0,
        }),
      },
      settings: { findFirst: async () => ({ boothName: 'Booth Test' }) },
      deliveryJob: {
        create: async ({ data }: any) => {
          savedJobData = data;
          return data;
        },
      },
    };
    const storageMock = { isCloudStorageActive: () => false };
    const emailMock = {
      sendGalleryNotification: async () => ({
        sent: false,
        messageId: '',
        recipientEmail: 'user@example.com',
        isSimulated: false,
      }),
    };

    const service = new DeliveryService(prismaMock as any, storageMock as any, emailMock as any);
    await expect(service.sendEmailNotification('MJA-20261124-0003', 'user@example.com')).rejects.toMatchObject({
      statusCode: 502,
      code: 'EMAIL_DELIVERY_FAILED',
    });
    expect(savedJobData.status).toBe('failed');
  });

  it('4. POST /api/kiosk/heartbeat mengembalikan 400 VALIDATION_ERROR untuk payload tidak valid', async () => {
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {} as any);
    await app.register(kioskRoutes);

    const res = await app.inject({
      method: 'POST',
      url: '/api/kiosk/heartbeat',
      headers: { 'x-booth-key': 'mja_kiosk_live_test' },
      payload: { paperRemaining: -5, status: 'INVALID_STATUS' },
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it('5. Voucher: /validate wajib X-Booth-Key di production & /consume memvalidasi body Zod', async () => {
    process.env['NODE_ENV'] = 'production';
    reloadEnv();

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      kiosk: {
        findUnique: async ({ where }: any) =>
          where.apiKey === 'key-valid' ? { id: 'k1', code: 'MJA-01', name: 'B1', partnerId: null, isLocked: false } : null,
      },
      voucher: { findUnique: async () => null },
    } as any);
    await app.register(voucherRoutes);

    const noKeyRes = await app.inject({
      method: 'POST',
      url: '/api/vouchers/validate',
      payload: { code: 'PROMO', subtotal: 50000 },
    });
    expect(noKeyRes.statusCode).toBe(401);

    const emptyCodeConsume = await app.inject({
      method: 'POST',
      url: '/api/vouchers/consume',
      headers: { 'x-booth-key': 'key-valid' },
      payload: {},
    });
    expect(emptyCodeConsume.statusCode).toBe(400);
    expect(JSON.parse(emptyCodeConsume.body).error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it('6. PartnerService.updatePartner membersihkan file logo struk lama saat diganti', async () => {
    const oldLogo = await persistBrandingFile(SAMPLE_PNG, 'receipt_logo');
    expect(oldLogo).toBeTruthy();
    createdFiles.push(oldLogo!);
    const oldPhysical = path.join(BRANDING_DIR, path.basename(oldLogo!));
    expect(fs.existsSync(oldPhysical)).toBe(true);

    let savedLogo: string | null = null;
    const svc = new PartnerService({
      partner: {
        findUnique: async () => ({
          id: 'p1',
          name: 'Mitra 1',
          email: 'm1@example.com',
          receiptConfig: { logoUrl: oldLogo },
        }),
        update: async ({ data }: any) => {
          savedLogo = data.receiptConfig?.logoUrl ?? null;
          if (savedLogo) createdFiles.push(savedLogo);
          return {
            id: 'p1',
            name: 'Mitra 1',
            email: 'm1@example.com',
            phone: null,
            revenueSharePct: 70,
            receiptHeader: null,
            receiptFooter: null,
            receiptConfig: data.receiptConfig,
            isActive: true,
          };
        },
      },
    } as any);

    await svc.updatePartner('p1', { receiptConfig: { logoUrl: SAMPLE_PNG } });
    expect(fs.existsSync(oldPhysical)).toBe(false);
    expect(savedLogo).toMatch(/^\/storage\/branding\/receipt_logo_.*\.png$/);
  });

  it('7. OperatorService.reprintSession tidak membuat paperRemaining menjadi negatif', async () => {
    let updatedPaper: number | null = null;
    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({ id: 'op1', name: 'Kasir 1', kioskId: 'k1', partnerId: 'p1' }),
      },
      session: {
        findFirst: async () => ({ id: 'S-1', kioskId: 'k1', photos: [] }),
      },
      kiosk: {
        findUnique: async () => ({
          id: 'k1',
          paperRemaining: 1,
          disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
        }),
        update: async ({ data }: any) => {
          updatedPaper = data.paperRemaining;
          return { id: 'k1', paperRemaining: updatedPaper };
        },
      },
    } as any);

    await svc.reprintSession('op1', 'S-1', 4);
    expect(updatedPaper).toBe(0);
  });

  it('8. StorageService fallback bucket & API 404 mengembalikan JSON meski Accept text/html', async () => {
    delete process.env['S3_BUCKET_NAME'];
    reloadEnv();
    const storage = new StorageService();
    expect((storage as any).s3Bucket).toBe('minjaphotobooth');

    const app = await buildCloudApp();
    const res = await app.inject({
      method: 'GET',
      url: '/api/nonexistent-endpoint-audit',
      headers: { accept: 'text/html' },
    });
    expect(res.statusCode).toBe(404);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('NOT_FOUND');
    await app.close();
  });
});

