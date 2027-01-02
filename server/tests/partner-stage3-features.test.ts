// tests/partner-stage3-features.test.ts
// Verifikasi Tahap 3 (/gaskanpertahap): Edit Voucher Partner, Resend Email Sesi Partner & customerEmail (100% Offline)

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { signCustomToken } from '../src/utils/auth.util.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { partnerRoutes } from '../src/routes/partner.routes.js';
import { PartnerService } from '../src/services/partner.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
process.env['RESEND_API_KEY'] = '';
process.env['GALLERY_BASE_URL'] = 'https://gallery.minja.my.id';
reloadEnv();

function buildPartnerToken(partnerId = 'partner-a') {
  return signCustomToken({
    sub: partnerId,
    partnerId,
    role: 'partner',
    expiresIn: '1h',
  }).token;
}

describe('Stage 3 Partner Portal Backend Endpoints (100% Offline)', () => {
  beforeEach(() => {
    reloadEnv();
  });

  it('1. PATCH /api/partner/vouchers/:id memperbarui voucher milik sendiri & menolak lintas mitra (403)', async () => {
    const vouchers: any[] = [
      {
        id: 'v-1',
        code: 'PROMO10',
        name: 'Promo Awal',
        discountType: 'percentage',
        discountValue: 10,
        minSpend: 30000,
        maxDiscount: 15000,
        validFrom: new Date('2026-01-01T00:00:00Z'),
        validUntil: new Date('2026-12-31T23:59:59Z'),
        usageLimit: 50,
        usedCount: 3,
        isActive: true,
        partnerId: 'partner-a',
        kioskId: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        id: 'v-2',
        code: 'OTHER20',
        name: 'Voucher Mitra Lain',
        discountType: 'fixed',
        discountValue: 5000,
        minSpend: 0,
        maxDiscount: null,
        validFrom: new Date('2026-01-01T00:00:00Z'),
        validUntil: new Date('2026-12-31T23:59:59Z'),
        usageLimit: 20,
        usedCount: 0,
        isActive: true,
        partnerId: 'partner-b',
        kioskId: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ];

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      partner: {
        findUnique: async ({ where }: any) =>
          where.id === 'partner-a' ? { id: 'partner-a', isActive: true } : null,
      },
      kiosk: {
        findFirst: async ({ where }: any) =>
          where.id === 'kiosk-a1' && where.partnerId === 'partner-a'
            ? { id: 'kiosk-a1', code: 'MJA-A1', name: 'Booth A1', partnerId: 'partner-a' }
            : null,
      },
      voucher: {
        findUnique: async ({ where }: any) => {
          if (where.id) return vouchers.find((v) => v.id === where.id) || null;
          if (where.code) return vouchers.find((v) => v.code === where.code) || null;
          return null;
        },
        update: async ({ where, data }: any) => {
          const target = vouchers.find((v) => v.id === where.id)!;
          Object.assign(target, data);
          return {
            ...target,
            kiosk: target.kioskId === 'kiosk-a1' ? { id: 'kiosk-a1', code: 'MJA-A1', name: 'Booth A1' } : null,
          };
        },
      },
    } as any);
    await app.register(partnerRoutes);

    const token = buildPartnerToken('partner-a');

    // Cross-tenant attempt -> 403
    const forbiddenRes = await app.inject({
      method: 'PATCH',
      url: '/api/partner/vouchers/v-2',
      headers: { Authorization: `Bearer ${token}` },
      payload: { name: 'Dibajak' },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // Invalid cross-tenant kioskId -> 403
    const badKioskRes = await app.inject({
      method: 'PATCH',
      url: '/api/partner/vouchers/v-1',
      headers: { Authorization: `Bearer ${token}` },
      payload: { kioskId: 'kiosk-milik-lain' },
    });
    expect(badKioskRes.statusCode).toBe(403);

    // Valid edit -> 200
    const okRes = await app.inject({
      method: 'PATCH',
      url: '/api/partner/vouchers/v-1',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        code: 'PROMO25',
        name: 'Promo Weekend',
        discountValue: 25,
        usageLimit: 120,
        kioskId: 'kiosk-a1',
      },
    });
    expect(okRes.statusCode).toBe(200);
    const body = okRes.json();
    expect(body.success).toBe(true);
    expect(body.data.code).toBe('PROMO25');
    expect(body.data.discountValue).toBe(25);
    expect(body.data.quota).toBe(120);
    expect(body.data.kioskCode).toBe('MJA-A1');

    await app.close();
  });

  it('2. POST /api/partner/sessions/:id/resend-email menegakkan kepemilikan mitra, galeri, & email', async () => {
    const sessionsData: Record<string, any> = {
      'sess-own': {
        id: 'sess-own',
        kiosk: { partnerId: 'partner-a', name: 'Booth Mall A' },
        gallery: { token: 'tok-abc' },
        deliveryJobs: [{ channel: 'email', email: 'pembeli@example.com' }],
      },
      'sess-nogallery': {
        id: 'sess-nogallery',
        kiosk: { partnerId: 'partner-a', name: 'Booth Mall A' },
        gallery: null,
        deliveryJobs: [{ channel: 'email', email: 'pembeli@example.com' }],
      },
      'sess-other': {
        id: 'sess-other',
        kiosk: { partnerId: 'partner-b', name: 'Booth B' },
        gallery: { token: 'tok-xyz' },
        deliveryJobs: [{ channel: 'email', email: 'other@example.com' }],
      },
    };

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      partner: {
        findUnique: async ({ where }: any) =>
          where.id === 'partner-a' ? { id: 'partner-a', isActive: true } : null,
      },
      session: {
        findUnique: async ({ where }: any) => sessionsData[where.id] || null,
      },
    } as any);
    await app.register(partnerRoutes);

    const token = buildPartnerToken('partner-a');

    // Cross-tenant session -> 404
    const crossRes = await app.inject({
      method: 'POST',
      url: '/api/partner/sessions/sess-other/resend-email',
      headers: { Authorization: `Bearer ${token}` },
      payload: { targetEmail: 'hack@example.com' },
    });
    expect(crossRes.statusCode).toBe(404);

    // Session without gallery -> 400
    const noGalRes = await app.inject({
      method: 'POST',
      url: '/api/partner/sessions/sess-nogallery/resend-email',
      headers: { Authorization: `Bearer ${token}` },
      payload: { targetEmail: 'pembeli@example.com' },
    });
    expect(noGalRes.statusCode).toBe(400);

    // Valid resend using fallback session deliveryJob email -> 200 (simulated in NODE_ENV=test)
    const okFallback = await app.inject({
      method: 'POST',
      url: '/api/partner/sessions/sess-own/resend-email',
      headers: { Authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(okFallback.statusCode).toBe(200);
    expect(okFallback.json().data.recipientEmail).toBe('pembeli@example.com');
    expect(okFallback.json().data.sent).toBe(true);

    // Valid resend using override targetEmail -> 200
    const okOverride = await app.inject({
      method: 'POST',
      url: '/api/partner/sessions/sess-own/resend-email',
      headers: { Authorization: `Bearer ${token}` },
      payload: { targetEmail: 'baru@example.com' },
    });
    expect(okOverride.statusCode).toBe(200);
    expect(okOverride.json().data.recipientEmail).toBe('baru@example.com');

    await app.close();
  });

  it('3. PartnerService.getPartnerSessions mengembalikan customerEmail bersama token galeri', async () => {
    const svc = new PartnerService({
      partner: {
        findUnique: async () => ({
          id: 'partner-a',
          kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1' }],
        }),
      },
      session: {
        count: async () => 1,
        findMany: async () => [
          {
            id: 'MJA-20261124-0007',
            kioskId: 'k1',
            totalPrice: 40000,
            photosPrinted: 2,
            totalPrints: 2,
            additionalPrints: 0,
            shotsTaken: 4,
            state: 'COMPLETED',
            createdAt: new Date('2026-11-24T08:00:00Z'),
            completedAt: new Date('2026-11-24T08:05:00Z'),
            package: { id: 'p1', name: 'Paket Duo', price: 40000 },
            kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
            gallery: { id: 'g1', token: 'secret-tok', expiresAt: new Date('2026-11-26T08:00:00Z') },
            deliveryJobs: [{ id: 'd1', channel: 'email', email: 'fan@example.com', status: 'SENT' }],
          },
        ],
      },
    } as any);

    const res = await svc.getPartnerSessions('partner-a', { page: 1, limit: 10 });
    expect(res.items).toHaveLength(1);
    expect(res.items[0].hasGallery).toBe(true);
    expect(res.items[0].galleryToken).toBe('secret-tok');
    expect(res.items[0].emailDeliveryStatus).toBe('SENT');
    expect(res.items[0].customerEmail).toBe('fan@example.com');
  });

  it('4. PATCH /api/partner/profile menerima payload penuh ThermalReceiptSettingsTab (logoSize small/medium/large & dividerStyle stars)', async () => {
    const partnerRecord: any = {
      id: 'partner-a',
      name: 'Mitra Alpha',
      email: 'alpha@example.com',
      phone: '08123456789',
      revenueSharePct: 70,
      receiptHeader: null,
      receiptFooter: null,
      receiptAddress: null,
      receiptSocial: null,
      receiptPolicy: null,
      receiptPaperWidth: 58,
      receiptConfig: null,
      isActive: true,
    };

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      partner: {
        findUnique: async ({ where }: any) =>
          where.id === 'partner-a' ? { ...partnerRecord } : null,
        update: async ({ where, data }: any) => {
          if (where.id !== 'partner-a') throw new Error('Not found');
          Object.assign(partnerRecord, data);
          return { ...partnerRecord };
        },
      },
    } as any);
    await app.register(partnerRoutes);

    const token = buildPartnerToken('partner-a');

    for (const variant of [
      { logoSize: 'medium', dividerStyle: 'dashed', paperWidth: 58 },
      { logoSize: 'small', dividerStyle: 'stars', paperWidth: 80 },
      { logoSize: 'large', dividerStyle: 'dotted', paperWidth: 80 },
    ]) {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/partner/profile',
        headers: { Authorization: `Bearer ${token}` },
        payload: {
          receiptHeader: 'MINJA STUDIO CABANG BANDUNG',
          receiptFooter: 'Terima kasih sudah berfoto!',
          phone: '0812-0000-1111',
          receiptAddress: 'Jl. Braga No. 10 Bandung',
          receiptSocial: '@minja.bandung',
          receiptPolicy: 'Komplain maksimal 10 menit.',
          receiptPaperWidth: variant.paperWidth,
          receiptConfig: {
            logoUrl: null,
            logoSize: variant.logoSize,
            tagline: 'Capture Your Best Moments',
            dividerStyle: variant.dividerStyle,
            showLogo: true,
            showHeader: true,
            showTagline: true,
            showBranch: true,
            showAddress: true,
            showPhone: true,
            showSocial: true,
            showOrderId: true,
            showDateTime: true,
            showCashier: true,
            showKiosk: true,
            showNote: true,
            showItems: true,
            showPayment: true,
            showPassBox: true,
            showQr: true,
            showFooter: true,
            showPolicy: true,
            showWatermark: false,
          },
          // Pastikan field sensitif tidak dapat diubah sendiri oleh mitra
          revenueSharePct: 99,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.success).toBe(true);
      expect(body.data.receiptPaperWidth).toBe(variant.paperWidth);
      expect(body.data.receiptConfig.logoSize).toBe(variant.logoSize);
      expect(body.data.receiptConfig.dividerStyle).toBe(variant.dividerStyle);
      expect(body.data.receiptConfig.showWatermark).toBe(false);
      expect(body.data.revenueSharePct).toBe(70);
    }

    await app.close();
  });

  it('5. PartnerPassesTab merender PassDetailModal sebelum PartnerPassActionModals dengan z-[55] agar dialog konfirmasi Hapus/Batalkan/Perpanjang tidak tertutup', () => {
    const passesTabPath = path.resolve(
      process.cwd(),
      '../frontend/src/pages/partner/tabs/PartnerPassesTab.tsx'
    );
    const actionModalsPath = path.resolve(
      process.cwd(),
      '../frontend/src/pages/partner/components/PartnerPassActionModals.tsx'
    );
    const passesTabSrc = fs.readFileSync(passesTabPath, 'utf8');
    const actionModalsSrc = fs.readFileSync(actionModalsPath, 'utf8');

    const detailIdx = passesTabSrc.indexOf('<PassDetailModal');
    const actionsIdx = passesTabSrc.indexOf('<PartnerPassActionModals');
    expect(detailIdx).toBeGreaterThan(-1);
    expect(actionsIdx).toBeGreaterThan(-1);
    expect(detailIdx).toBeLessThan(actionsIdx);

    // Delete, Revoke, dan Extend confirmation overlays harus berada di z-[55] di atas PassDetailModal (z-50)
    const z55Matches = actionModalsSrc.match(/fixed inset-0 z-\[55\]/g) || [];
    expect(z55Matches.length).toBe(3);
  });
});
