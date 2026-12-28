// tests/cloud-audit-stage2.test.ts
// Verifikasi Tahap 2 (/gaskanpertahap): Sinkronisasi Finansial, Owner Settings API & Env Cleanup (100% Offline)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { signAdminToken, signCustomToken } from '../src/utils/auth.util.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { settingsRoutes } from '../src/routes/settings.routes.js';
import { SettingsService, persistBrandingFile } from '../src/services/settings.service.js';
import { PartnerService } from '../src/services/partner.service.js';
import { OwnerService } from '../src/services/owner.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BRANDING_DIR = path.resolve(__dirname, '../storage/branding');

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
reloadEnv();

const SAMPLE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Stage 2 Audit Fixes — Financial Parity, Owner Settings API & Env', () => {
  const createdFiles: string[] = [];

  afterEach(async () => {
    SettingsService.clearCache();
    for (const rel of createdFiles.splice(0, createdFiles.length)) {
      const target = path.join(BRANDING_DIR, path.basename(rel));
      if (fs.existsSync(target)) {
        await fs.promises.unlink(target).catch(() => {});
      }
    }
  });

  it('1. PartnerService.getPartnerAnalytics memakai filter sesi lunas lintas state & kecualikan TEST-*', async () => {
    let capturedWhere: any = null;
    const svc = new PartnerService({
      partner: {
        findUnique: async () => ({
          id: 'p1',
          name: 'Mitra 1',
          revenueSharePct: 70,
          kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1' }],
        }),
      },
      session: {
        findMany: async ({ where }: any) => {
          capturedWhere = where;
          return [
            { id: 's1', kioskId: 'k1', totalPrice: 50000, photosPrinted: 2, createdAt: new Date() },
            { id: 's2', kioskId: 'k1', totalPrice: 35000, photosPrinted: 1, createdAt: new Date() },
          ];
        },
      },
    } as any);

    const res = await svc.getPartnerAnalytics('p1');
    expect(capturedWhere.state).toBeUndefined();
    expect(Array.isArray(capturedWhere.OR)).toBe(true);
    expect(capturedWhere.payments?.none?.OR).toBeDefined();
    expect(res.summary.totalGrossRevenue).toBe(85000);
    expect(res.summary.partnerShare).toBe(59500);
    expect(res.summary.minjaShare).toBe(25500);
  });

  it('2. PartnerService.getPartnerFinancialAnalytics menolak sesi dengan orderId TEST-*', async () => {
    const svc = new PartnerService({
      partner: {
        findUnique: async () => ({
          id: 'p1',
          name: 'Mitra 1',
          revenueSharePct: 70,
          kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1', status: 'ONLINE', paperRemaining: 400, paperRollCapacity: 400 }],
        }),
      },
      session: {
        findMany: async () => [
          {
            id: 's-real',
            kioskId: 'k1',
            basePrice: 50000,
            additionalPrints: 0,
            additionalPrintCost: 0,
            totalPrice: 50000,
            photosPrinted: 2,
            createdAt: new Date(),
            package: { id: 'pkg', name: 'Paket', price: 50000 },
            kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
            accessCode: null,
            payments: [{ id: 'pay1', paymentType: 'qris', grossAmount: 50000, orderId: 'MJA-001', transactionStatus: 'settlement' }],
          },
          {
            id: 's-test',
            kioskId: 'k1',
            basePrice: 50000,
            additionalPrints: 0,
            additionalPrintCost: 0,
            totalPrice: 50000,
            photosPrinted: 1,
            createdAt: new Date(),
            package: { id: 'pkg', name: 'Paket', price: 50000 },
            kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
            accessCode: null,
            payments: [{ id: 'pay2', paymentType: 'qris', grossAmount: 50000, orderId: 'TEST-1234', transactionStatus: 'settlement' }],
          },
        ],
        aggregate: async () => ({ _sum: { totalPrice: 50000 } }),
      },
    } as any);

    const analytics = await svc.getPartnerFinancialAnalytics('p1', { period: 'today' });
    expect(analytics.summary.grossRevenue).toBe(50000);
    expect(analytics.summary.totalSessions).toBe(1);
  });

  it('3. OwnerService.getPartnerDrilldown lewati query payment saat kiosk kosong & pakai settlementTime', async () => {
    let paymentFindCount = 0;
    const svc = new OwnerService({
      partner: {
        findUnique: async () => ({
          id: 'p-empty',
          name: 'Mitra Kosong',
          email: 'empty@example.com',
          phone: null,
          revenueSharePct: 70,
          receiptHeader: null,
          receiptFooter: null,
          isActive: true,
          createdAt: new Date(),
          kiosks: [],
          operators: [],
        }),
      },
      voucher: { findMany: async () => [] },
      accessCode: { findMany: async () => [] },
      payment: {
        findMany: async () => {
          paymentFindCount++;
          return [];
        },
      },
    } as any);

    const res = await svc.getPartnerDrilldown('p-empty');
    expect(paymentFindCount).toBe(0);
    expect(res.financialSummary.totalGrossRevenue).toBe(0);
  });

  it('4. GET/PATCH /api/owner/settings mewajibkan auth admin, simpan logo fisik, hapus logo lama, & bersihkan Base64 JSON', async () => {
    SettingsService.clearCache();
    const oldLogoRel = await persistBrandingFile(SAMPLE_PNG, 'logo');
    createdFiles.push(oldLogoRel!);
    const oldPhysical = path.join(BRANDING_DIR, path.basename(oldLogoRel!));
    expect(fs.existsSync(oldPhysical)).toBe(true);

    let dbRow: any = {
      id: 'set-1',
      boothName: 'MinjaPhotobooth',
      brandTitle: 'Minja Studio',
      welcomeText: 'Selamat datang!',
      primaryColor: '#6C5CE7',
      secondaryColor: '#A29BFE',
      logoUrl: oldLogoRel,
      wallpaperUrl: null,
      emailDeliveryEnabled: true,
      galleryEnabled: true,
      livePhotoEnabled: true,
      whatsappNumber: '6281321699090',
      instagramHandle: '@minjabooth',
      studioAddress: 'Jakarta',
      promoHeadline: 'Headline',
      promoSubheadline: 'Subheadline',
      eventPackages: null,
      pageBuilderLanding: null,
      pageBuilderGallery: null,
      customCss: '',
    };

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      settings: {
        findFirst: async () => dbRow,
        update: async ({ data }: any) => {
          dbRow = { ...dbRow, ...data };
          if (typeof data.logoUrl === 'string' && data.logoUrl.startsWith('/storage/branding/')) {
            createdFiles.push(data.logoUrl);
          }
          return dbRow;
        },
      },
    } as any);
    await app.register(settingsRoutes);

    // 1. Tanpa token -> 401
    const unauthRes = await app.inject({
      method: 'PATCH',
      url: '/api/owner/settings',
      payload: { boothName: 'Hacker Booth' },
    });
    expect(unauthRes.statusCode).toBe(401);

    // 2. Partner token (bukan admin/owner) -> 403
    const partnerJwt = signCustomToken({ sub: 'p1', role: 'partner', partnerId: 'p1' }).token;
    const forbiddenRes = await app.inject({
      method: 'PATCH',
      url: '/api/owner/settings',
      headers: { authorization: `Bearer ${partnerJwt}` },
      payload: { boothName: 'Partner Hijack' },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // 3. Owner token -> 200, logo lama terhapus, Base64 dalam JSON & CSS dibersihkan
    const ownerJwt = signAdminToken('admin-1', 'owner').token;
    const okRes = await app.inject({
      method: 'PATCH',
      url: '/api/owner/settings',
      headers: { authorization: `Bearer ${ownerJwt}` },
      payload: {
        boothName: 'Minja Flagship',
        logoUrl: SAMPLE_PNG,
        pageBuilderLanding: {
          theme: { primaryColor: '#111111' },
          embeddedHack: SAMPLE_PNG,
        },
        customCss: 'body { background: url(data:image/png;base64,AAAA); }',
      },
    });
    expect(okRes.statusCode).toBe(200);
    const body = JSON.parse(okRes.body);
    expect(body.success).toBe(true);
    expect(body.data.boothName).toBe('Minja Flagship');
    expect(body.data.logoUrl).toMatch(/^\/storage\/branding\/logo_.*\.png$/);
    expect(fs.existsSync(oldPhysical)).toBe(false);
    expect(body.data.pageBuilderLanding.embeddedHack).toBeUndefined();
    expect(body.data.customCss).toBe('');

    await app.close();
  });

  it('5. env.ts tidak memakai hardcoded weak default key untuk CLOUD_MASTER_KEY / BOOTH_API_KEY', () => {
    delete process.env['CLOUD_MASTER_KEY'];
    delete process.env['BOOTH_API_KEY'];
    const loaded = reloadEnv();
    expect(loaded.CLOUD_MASTER_KEY).toBe('');
    expect(loaded.BOOTH_API_KEY).toBe('');
  });
});

