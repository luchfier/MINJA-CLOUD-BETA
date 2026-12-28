// tests/owner-stage1-fixes.test.ts
// Verifikasi Tahap 1 (/gaskanpertahap Owner Portal): Kiosk partnerId, resendEmail jujur, criticalPaperAlerts, & getNetworkSessions (100% Offline)

import { describe, it, expect, beforeEach } from 'vitest';
import { reloadEnv } from '../src/config/env.js';
import { KioskService } from '../src/services/kiosk.service.js';
import { OwnerService } from '../src/services/owner.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
process.env['RESEND_API_KEY'] = '';
process.env['GALLERY_BASE_URL'] = 'https://gallery.minja.my.id';
reloadEnv();

describe('Owner Stage 1 Audit Fixes (100% Offline)', () => {
  beforeEach(() => {
    process.env['NODE_ENV'] = 'test';
    process.env['RESEND_API_KEY'] = '';
    reloadEnv();
  });

  it('1. KioskService.listKiosks & getKioskById mengembalikan partnerId dengan benar', async () => {
    const now = new Date();
    const svc = new KioskService({
      kiosk: {
        findMany: async () => [
          {
            id: 'k1',
            code: 'MJA-01',
            name: 'Booth Mitra',
            location: 'Mall A',
            partnerId: 'p-123',
            apiKey: 'key-1',
            hardwareId: null,
            status: 'ONLINE',
            paperRemaining: 200,
            paperRollCapacity: 400,
            disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
            printerStatus: 'Ready',
            cameraStatus: 'Connected',
            isLocked: false,
            lockReason: null,
            lastHeartbeat: now,
            ipAddress: '127.0.0.1',
            appVersion: '2.0.0',
            createdAt: now,
            updatedAt: now,
          },
        ],
        findUnique: async () => ({
          id: 'k1',
          code: 'MJA-01',
          name: 'Booth Mitra',
          location: 'Mall A',
          partnerId: 'p-123',
          apiKey: 'key-1',
          hardwareId: null,
          status: 'ONLINE',
          paperRemaining: 200,
          paperRollCapacity: 400,
          disabledPackageIds: [],
          printerStatus: 'Ready',
          cameraStatus: 'Connected',
          isLocked: false,
          lockReason: null,
          lastHeartbeat: now,
          ipAddress: '127.0.0.1',
          appVersion: '2.0.0',
          createdAt: now,
          updatedAt: now,
        }),
      },
      session: {
        groupBy: async () => [],
        count: async () => 0,
        aggregate: async () => ({ _sum: { totalPrice: 0 } }),
      },
    } as any);

    const list = await svc.listKiosks();
    expect(list).toHaveLength(1);
    expect(list[0].partnerId).toBe('p-123');
    expect(list[0].paperTrackingEnabled).toBe(true);

    const one = await svc.getKioskById('k1');
    expect(one?.partnerId).toBe('p-123');
  });

  it('2. OwnerService.resendEmail melempar AppError saat sesi/galeri/email tidak valid & sukses di mode test', async () => {
    const mockSessions: Record<string, any> = {
      's-no-gallery': {
        id: 's-no-gallery',
        kiosk: { name: 'Booth A' },
        gallery: null,
        deliveryJobs: [{ channel: 'email', email: 'user@example.com' }],
      },
      's-valid': {
        id: 's-valid',
        kiosk: { name: 'Booth A' },
        gallery: { token: 'tok-123' },
        deliveryJobs: [{ channel: 'email', email: 'user@example.com' }],
      },
    };

    const svc = new OwnerService({
      session: {
        findUnique: async ({ where }: any) => mockSessions[where.id] || null,
      },
    } as any);

    await expect(svc.resendEmail('s-missing', 'x@example.com')).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.resendEmail('s-no-gallery', 'x@example.com')).rejects.toMatchObject({ statusCode: 400 });

    const ok = await svc.resendEmail('s-valid');
    expect(ok.sent).toBe(true);
    expect(ok.recipientEmail).toBe('user@example.com');
  });

  it('3. OwnerService.getNetworkFinancialAnalytics criticalPaperAlerts hanya memantau booth dengan pelacakan kertas aktif', async () => {
    const staleDate = new Date(Date.now() - 600_000);
    const freshDate = new Date();
    const svc = new OwnerService({
      partner: {
        findMany: async () => [],
      },
      kiosk: {
        findMany: async () => [
          {
            id: 'k-tracked',
            code: 'MJA-01',
            name: 'Booth Tracked',
            status: 'ONLINE',
            isLocked: false,
            lastHeartbeat: freshDate,
            paperRemaining: 20,
            paperRollCapacity: 400,
            disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
            partner: { id: 'p1', name: 'Mitra 1', revenueSharePct: 70 },
          },
          {
            id: 'k-untracked',
            code: 'MJA-02',
            name: 'Booth Untracked',
            status: 'ONLINE',
            isLocked: false,
            lastHeartbeat: staleDate,
            paperRemaining: 5,
            paperRollCapacity: 400,
            disabledPackageIds: [],
            partner: { id: 'p1', name: 'Mitra 1', revenueSharePct: 70 },
          },
        ],
      },
      payment: { findMany: async () => [] },
      session: { findMany: async () => [] },
    } as any);

    const res = await svc.getNetworkFinancialAnalytics({ period: 'today' });
    expect(res.criticalPaperAlerts).toHaveLength(1);
    expect(res.criticalPaperAlerts[0].kioskCode).toBe('MJA-01');
    expect(res.criticalPaperAlerts[0].isOnline).toBe(true);
  });

  it('4. OwnerService.getNetworkSessions tidak mengarang file dummy saat photos kosong & menyertakan galleryToken', async () => {
    const now = new Date('2026-11-24T08:00:00Z');
    const svc = new OwnerService({
      session: {
        count: async () => 1,
        findMany: async () => [
          {
            id: 'MJA-20261124-0009',
            kioskId: 'k1',
            totalPrice: 50000,
            totalPrints: 2,
            photosPrinted: 2,
            state: 'COMPLETED',
            createdAt: now,
            packageName: 'Paket VIP',
            package: { name: 'Paket VIP' },
            kiosk: { code: 'MJA-01', name: 'Booth 1', partnerId: 'p1', partner: { name: 'Mitra 1' } },
            accessCode: null,
            payments: [{ paymentType: 'qris', transactionStatus: 'settlement', orderId: 'ORD-9' }],
            deliveryJobs: [{ channel: 'email', status: 'SENT', email: 'fan@example.com', sentAt: now }],
            gallery: { token: 'gal-tok-9' },
            photos: [],
          },
        ],
      },
    } as any);

    const res = await svc.getNetworkSessions({ page: 1, limit: 10 });
    expect(res.items).toHaveLength(1);
    expect(res.items[0].files).toEqual([]);
    expect(res.items[0].galleryToken).toBe('gal-tok-9');
  });
});

