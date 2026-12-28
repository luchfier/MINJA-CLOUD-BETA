// tests/owner-stage2-features.test.ts
// Verifikasi Tahap 2 (/gaskanpertahap Owner Portal): Network dailyTrend & KioskService.updateKiosk (100% Offline)

import { describe, it, expect, beforeEach } from 'vitest';
import { reloadEnv } from '../src/config/env.js';
import { OwnerService } from '../src/services/owner.service.js';
import { KioskService } from '../src/services/kiosk.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
reloadEnv();

describe('Owner Stage 2 Features (100% Offline)', () => {
  beforeEach(() => {
    reloadEnv();
  });

  it('1. OwnerService.getNetworkFinancialAnalytics menghitung dailyTrend harian WIB (omzet, royalty, share, sesi)', async () => {
    const day1 = new Date('2026-11-23T06:00:00.000Z'); // 13:00 WIB Nov 23
    const day2 = new Date('2026-11-24T17:30:00.000Z'); // 00:30 WIB Nov 25

    const svc = new OwnerService({
      partner: {
        findMany: async () => [
          {
            id: 'p1',
            name: 'Mitra Satu',
            email: 'p1@example.com',
            revenueSharePct: 70,
            kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1', status: 'ONLINE', paperRemaining: 200, paperRollCapacity: 400, partnerId: 'p1' }],
          },
        ],
      },
      kiosk: {
        findMany: async () => [
          {
            id: 'k1',
            code: 'MJA-01',
            name: 'Booth 1',
            status: 'ONLINE',
            isLocked: false,
            lastHeartbeat: new Date(),
            paperRemaining: 200,
            paperRollCapacity: 400,
            disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
            partner: { id: 'p1', name: 'Mitra Satu', revenueSharePct: 70 },
          },
        ],
      },
      payment: {
        findMany: async () => [
          {
            grossAmount: 50000,
            orderId: 'ORD-1',
            paymentType: 'qris',
            settlementTime: day1,
            createdAt: day1,
            session: { kioskId: 'k1', basePrice: 50000, accessCode: null },
          },
          {
            grossAmount: 100000,
            orderId: 'ORD-2',
            paymentType: 'cash',
            settlementTime: day2,
            createdAt: day2,
            session: { kioskId: 'k1', basePrice: 100000, accessCode: null },
          },
        ],
      },
      session: {
        findMany: async () => [
          { totalPrints: 2, createdAt: day1 },
          { totalPrints: 4, createdAt: day2 },
        ],
      },
    } as any);

    const res = await svc.getNetworkFinancialAnalytics({ period: '7d' });
    expect(res.dailyTrend).toHaveLength(2);
    expect(res.dailyTrend[0]).toMatchObject({
      date: '2026-11-23',
      revenue: 50000,
      partnerShare: 35000,
      minjaRoyalty: 15000,
      sessionsCount: 1,
    });
    expect(res.dailyTrend[1]).toMatchObject({
      date: '2026-11-25',
      revenue: 100000,
      partnerShare: 70000,
      minjaRoyalty: 30000,
      sessionsCount: 1,
    });
  });

  it('2. KioskService.updateKiosk mengedit data booth & validasi partner tujuan dengan AppError 404', async () => {
    const kioskStore: any = {
      id: 'k1',
      code: 'MJA-01',
      name: 'Booth Lama',
      location: 'Lobby',
      paperRollCapacity: 400,
      partnerId: null,
    };

    const svc = new KioskService({
      kiosk: {
        findUnique: async ({ where }: any) => (where.id === 'k1' ? kioskStore : null),
        update: async ({ data }: any) => {
          Object.assign(kioskStore, {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.location !== undefined ? { location: data.location } : {}),
            ...(data.paperRollCapacity !== undefined ? { paperRollCapacity: data.paperRollCapacity } : {}),
            ...(data.partnerId !== undefined ? { partnerId: data.partnerId } : {}),
          });
          return kioskStore;
        },
      },
      partner: {
        findUnique: async ({ where }: any) => (where.id === 'p-valid' ? { id: 'p-valid' } : null),
      },
    } as any);

    await expect(svc.updateKiosk('missing', { name: 'X' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.updateKiosk('k1', { partnerId: 'p-missing' })).rejects.toMatchObject({ statusCode: 404 });

    const updated = await svc.updateKiosk('k1', {
      name: 'Booth Baru',
      location: 'Atrium VIP',
      paperRollCapacity: 700,
      partnerId: 'p-valid',
    });
    expect(updated.name).toBe('Booth Baru');
    expect(updated.location).toBe('Atrium VIP');
    expect(updated.paperRollCapacity).toBe(700);
    expect(updated.partnerId).toBe('p-valid');
  });
});

