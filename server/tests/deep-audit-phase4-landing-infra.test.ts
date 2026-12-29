// tests/deep-audit-phase4-landing-infra.test.ts
// Offline regression tests untuk Deep Audit Fase 4 (Landing Page, Routing, CSP, CORS, Page Builder & PIN Parity):
// - A-T1: Fastify v5 reply.redirect(url, 302) mengembalikan 302 Location valid (bukan HTTP 500)
// - A-T2 & A-T3: Helmet CSP aktif (script-src 'self', frame-ancestors 'self') & CORS reject mengembalikan non-500 tanpa ACAO
// - A-S7: SPA fallback hanya untuk GET/HEAD & strip query pada /api?x=1 dan /storage?x=1 -> JSON 404
// - A-T4: settings.routes menolak pageBuilderLanding non-objek / terlalu dalam & menerima objek valid
// - A-S9: SettingsService.migrateLegacyBranding tahan terhadap Base64 korup tanpa menjatuhkan GET /api/settings
// - PIN Parity: Owner & Partner routes menyelaraskan batas panjang PIN 4-12 karakter dengan Operator login

import fs from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { buildCloudApp } from '../src/app.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { deliveryRoutes } from '../src/routes/delivery.routes.js';
import { settingsRoutes } from '../src/routes/settings.routes.js';
import { ownerRoutes } from '../src/routes/owner.routes.js';
import { partnerRoutes } from '../src/routes/partner.routes.js';
import { SettingsService } from '../src/services/settings.service.js';
import { signCustomToken } from '../src/utils/auth.util.js';

describe('Deep Audit Fase 4 — Landing, Routing, CSP, CORS & Kontrak UI (100% Offline)', () => {
  beforeEach(() => {
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
    process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
    process.env['NODE_ENV'] = 'test';
    reloadEnv();
    SettingsService.clearCache();
  });

  it('A-T1: GET /s/:sessionId mengirim HTTP 302 Location valid (argumen Fastify v5 benar) saat template SPA tidak tersedia', async () => {
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {} as any);
    await app.register(deliveryRoutes);

    const statSpy = vi.spyOn(fs.promises, 'stat').mockRejectedValue(new Error('ENOENT'));
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/s/MJA-20261230-0001?token=1234-abcdef1234567890abcdef12',
        headers: { host: 'minja.my.id' },
      });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe(
        'https://gallery.minja.my.id/s/MJA-20261230-0001?token=1234-abcdef1234567890abcdef12'
      );
    } finally {
      statSpy.mockRestore();
      await app.close();
    }
  });

  it('A-T2, A-T3 & A-S7: Helmet CSP ketat aktif, CORS reject tanpa 500, & SPA fallback menolak POST serta /api?x=1', async () => {
    const app = await buildCloudApp();
    try {
      // 1. Origin tidak diizinkan -> TIDAK BOLEH 500, dan tanpa header ACAO
      const badOriginRes = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'https://evil-attacker.example.com' },
      });
      expect(badOriginRes.statusCode).toBe(200);
      expect(badOriginRes.headers['access-control-allow-origin']).toBeUndefined();

      // Verifikasi Helmet CSP header aktif dengan script-src 'self' & frame-ancestors 'self'
      const csp = String(badOriginRes.headers['content-security-policy'] || '');
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'self'");
      expect(csp).not.toContain('unsafe-eval');

      // 2. Origin sah -> ACAO dikembalikan
      const okOriginRes = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'https://minja.my.id' },
      });
      expect(okOriginRes.statusCode).toBe(200);
      expect(okOriginRes.headers['access-control-allow-origin']).toBe('https://minja.my.id');

      // 3. A-S7: POST tidak dikenal atau GET /api?x=1 / /storage?x=1 -> JSON 404 (bukan HTML 200)
      const postNotFound = await app.inject({
        method: 'POST',
        url: '/halaman-tidak-ada',
        headers: { accept: 'text/html' },
      });
      expect(postNotFound.statusCode).toBe(404);
      expect(postNotFound.headers['content-type']).toContain('application/json');

      const apiQueryNotFound = await app.inject({
        method: 'GET',
        url: '/api/tidak-ada?x=1',
        headers: { accept: 'text/html' },
      });
      expect(apiQueryNotFound.statusCode).toBe(404);
      expect(apiQueryNotFound.headers['content-type']).toContain('application/json');

      const storageQueryNotFound = await app.inject({
        method: 'GET',
        url: '/storage?x=1',
        headers: { accept: 'text/html' },
      });
      expect(storageQueryNotFound.statusCode).toBe(404);
      expect(storageQueryNotFound.headers['content-type']).toContain('application/json');
    } finally {
      await app.close();
    }
  });

  it('A-T4: settings.routes menolak pageBuilderLanding non-objek / array / kedalaman >10', async () => {
    const adminToken = signCustomToken({ sub: 'admin-1', role: 'admin', expiresIn: '1h' }).token;
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      settings: {
        findFirst: async () => ({ id: 'set-1', boothName: 'Minja' }),
        update: async ({ data }: any) => ({ id: 'set-1', ...data }),
      },
    } as any);
    await app.register(settingsRoutes);

    try {
      const badArr = await app.inject({
        method: 'PATCH',
        url: '/api/owner/settings',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { pageBuilderLanding: ['not-an-object'] },
      });
      expect(badArr.statusCode).toBe(400);

      // Buat objek nested kedalaman 12 (> batas 10)
      let deepObj: any = { leaf: 'ok' };
      for (let i = 0; i < 12; i++) deepObj = { next: deepObj };

      const tooDeep = await app.inject({
        method: 'PATCH',
        url: '/api/owner/settings',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { pageBuilderLanding: deepObj },
      });
      expect(tooDeep.statusCode).toBe(400);

      const okRes = await app.inject({
        method: 'PATCH',
        url: '/api/owner/settings',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: {
          pageBuilderLanding: {
            stats: { title: 'Statistik', items: [{ id: '1', value: '100%', label: 'Studio' }] },
          },
        },
      });
      expect(okRes.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('A-S9: SettingsService.getPublicSettings tetap sukses meski DB memiliki Base64 logoUrl korup', async () => {
    const prismaMock: any = {
      settings: {
        findFirst: async () => ({
          id: 'set-corrupt',
          boothName: 'Minja Studio',
          brandTitle: 'Minja',
          welcomeText: 'Welcome',
          primaryColor: '#F59E0B',
          secondaryColor: '#38BDF8',
          logoUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', // tipe terlarang (melempar AppError 400 di persistBrandingFile)
          wallpaperUrl: null,
          emailDeliveryEnabled: true,
          galleryEnabled: true,
          livePhotoEnabled: true,
          whatsappNumber: '6281321699090',
          instagramHandle: '@minjabooth',
          studioAddress: 'Bandung',
          promoHeadline: null,
          promoSubheadline: null,
          eventPackages: null,
          pageBuilderLanding: null,
          pageBuilderGallery: null,
          customCss: null,
        }),
        update: async ({ data }: any) => ({
          id: 'set-corrupt',
          boothName: 'Minja Studio',
          ...data,
        }),
      },
    };

    const svc = new SettingsService(prismaMock);
    const pub = await svc.getPublicSettings();
    expect(pub.boothName).toBe('Minja Studio');
    expect(pub.logoUrl).toBeNull();
  });

  it('PIN Parity: Owner reset-pin & Partner create operator menyelaraskan batas panjang PIN 4-12 karakter', async () => {
    const adminToken = signCustomToken({ sub: 'admin-1', role: 'admin', expiresIn: '1h' }).token;
    const partnerToken = signCustomToken({ sub: 'p-1', partnerId: 'p-1', role: 'partner', expiresIn: '1h' }).token;

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      partner: { findUnique: async () => ({ id: 'p-1', name: 'Mitra 1', isActive: true }) },
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          name: 'Kasir 1',
          username: 'kasir1',
          partnerId: 'p-1',
          partner: { id: 'p-1', name: 'Mitra 1' },
        }),
        update: async ({ data }: any) => ({ id: 'op-1', name: 'Kasir 1', username: 'kasir1', ...data }),
      },
      auditLog: { create: async () => ({}) },
    } as any);
    await app.register(ownerRoutes);
    await app.register(partnerRoutes);

    try {
      // 13 karakter -> ditolak 400 di kedua route
      const ownerTooLong = await app.inject({
        method: 'POST',
        url: '/api/owner/operators/op-1/reset-pin',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { newPin: '1234567890123' },
      });
      expect(ownerTooLong.statusCode).toBe(400);

      const partnerTooLong = await app.inject({
        method: 'POST',
        url: '/api/partner/operators',
        headers: { Authorization: `Bearer ${partnerToken}` },
        payload: { name: 'Kasir Baru', username: 'kasirbaru', pin: '1234567890123' },
      });
      expect(partnerTooLong.statusCode).toBe(400);

      // 10 karakter -> diterima di Owner reset-pin (selaras dengan batas 4-12 Operator login)
      const ownerOk = await app.inject({
        method: 'POST',
        url: '/api/owner/operators/op-1/reset-pin',
        headers: { Authorization: `Bearer ${adminToken}` },
        payload: { newPin: '1234567890' },
      });
      expect(ownerOk.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
