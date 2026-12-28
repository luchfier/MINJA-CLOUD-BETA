import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { TransactionEngineService } from '../src/services/transactionEngine.service.js';
import { KioskService, invalidateKioskHeartbeatCache } from '../src/services/kiosk.service.js';
import { invalidateBoothAuthCache } from '../src/middleware/auth.middleware.js';
import { SettingsService } from '../src/services/settings.service.js';
import { OwnerService } from '../src/services/owner.service.js';
import { SessionNameEngine } from '../src/services/sessionNameEngine.service.js';

describe('Fase 2 Supabase Egress & Query Optimization (100% Offline Unit Tests)', () => {
  beforeAll(() => {
    loadEnv();
  });

  beforeEach(() => {
    TransactionEngineService.invalidateCache();
    invalidateKioskHeartbeatCache();
    invalidateBoothAuthCache();
    SettingsService.clearCache();
  });

  it('TransactionEngineService uses SQL skip/take pagination and caches summary aggregates (0 DB hits on repeat)', async () => {
    const paymentCount = vi.fn().mockResolvedValue(42);
    const paymentFindMany = vi.fn().mockResolvedValue([
      {
        id: 'pay-1',
        orderId: 'ORD-001',
        grossAmount: 35000,
        paymentType: 'qris',
        transactionStatus: 'settlement',
        sessionId: 'MJA-20261228-0001',
        createdAt: new Date('2026-12-28T05:00:00.000Z'),
        settlementTime: new Date('2026-12-28T05:01:00.000Z'),
        session: {
          basePrice: 35000,
          additionalPrints: 0,
          kioskId: 'k1',
          packageName: 'Paket Duo',
          package: null,
          accessCode: null,
          kiosk: { partnerId: 'p1', code: 'MJA-01', name: 'Booth 1', partner: { name: 'Mitra A' } },
        },
      },
    ]);
    const paymentAggregate = vi.fn().mockResolvedValue({
      _sum: { grossAmount: 350000 },
      _count: { id: 10 },
    });
    const auditFindMany = vi.fn().mockResolvedValue([]);

    const prismaMock: any = {
      payment: {
        count: paymentCount,
        findMany: paymentFindMany,
        aggregate: paymentAggregate,
      },
      auditLog: {
        findMany: auditFindMany,
      },
    };

    const svc = new TransactionEngineService(prismaMock);

    // 1. Fast path SQL pagination: must pass skip/take directly instead of take: 10000
    const pageRes = await svc.getCategorizedTransactions({ page: 2, limit: 15, dateMode: 'today' });
    expect(pageRes.total).toBe(42);
    expect(pageRes.items).toHaveLength(1);
    expect(paymentFindMany).toHaveBeenCalledTimes(1);
    expect(paymentFindMany.mock.calls[0][0].skip).toBe(15);
    expect(paymentFindMany.mock.calls[0][0].take).toBe(15);

    // 2. Summary uses SQL aggregate & caches for 60s
    paymentFindMany.mockClear();
    const sum1 = await svc.getTransactionSummary({ dateMode: 'today' });
    expect(sum1.totalGrossRevenue).toBe(350000);
    expect(paymentAggregate).toHaveBeenCalledTimes(3);

    // Repeat call hits RAM cache = 0 additional DB queries!
    const sum2 = await svc.getTransactionSummary({ dateMode: 'today' });
    expect(sum2.totalGrossRevenue).toBe(350000);
    expect(paymentAggregate).toHaveBeenCalledTimes(3);
  });

  it('KioskService.processHeartbeat serves idle repeats from 90s RAM cache and invalidates via invalidateBoothAuthCache', async () => {
    const recent = new Date();
    const findUnique = vi.fn().mockResolvedValue({
      id: 'kiosk-1',
      code: 'MJA-01',
      name: 'Booth 1',
      location: 'Mall A',
      status: 'ONLINE',
      hardwareId: 'HW-1',
      isLocked: false,
      lockReason: null,
      paperRemaining: 120,
      paperRollCapacity: 400,
      disabledPackageIds: [],
      printerStatus: 'READY',
      cameraStatus: 'READY',
      appVersion: '2.0.0',
      ipAddress: '127.0.0.1',
      lastHeartbeat: recent,
      partnerId: 'p1',
    });
    const prismaMock: any = {
      kiosk: {
        findUnique,
        update: vi.fn(),
      },
    };

    const svc = new KioskService(prismaMock);
    await svc.processHeartbeat('valid-key-1', { status: 'ONLINE' as any, hardwareId: 'HW-1', paperRemaining: 120 });
    await svc.processHeartbeat('valid-key-1', { status: 'ONLINE' as any, hardwareId: 'HW-1', paperRemaining: 120 });
    await svc.processHeartbeat('valid-key-1', { status: 'ONLINE' as any, hardwareId: 'HW-1', paperRemaining: 120 });

    // 3 heartbeats -> ONLY 1 DB read!
    expect(findUnique).toHaveBeenCalledTimes(1);

    // Trigger invalidation (e.g. booth locked/edited) -> next heartbeat re-reads fresh DB state
    invalidateBoothAuthCache({ kioskId: 'kiosk-1' });
    await svc.processHeartbeat('valid-key-1', { status: 'ONLINE' as any, hardwareId: 'HW-1', paperRemaining: 120 });
    expect(findUnique).toHaveBeenCalledTimes(2);

    // Invalid key negative cache blocks repeated DB queries for bogus keys
    findUnique.mockResolvedValueOnce(null);
    await expect(svc.processHeartbeat('bogus-key', {})).rejects.toMatchObject({ statusCode: 401 });
    await expect(svc.processHeartbeat('bogus-key', {})).rejects.toMatchObject({ statusCode: 401 });
    expect(findUnique).toHaveBeenCalledTimes(3);
  });

  it('SettingsService.getCachedOperationalMeta caches DB reads across gallery polls', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      boothName: 'Minja Studio',
      studioAddress: 'Jakarta',
      galleryEnabled: true,
      emailDeliveryEnabled: true,
    });
    const prismaMock: any = { settings: { findFirst } };

    const m1 = await SettingsService.getCachedOperationalMeta(prismaMock);
    const m2 = await SettingsService.getCachedOperationalMeta(prismaMock);
    expect(m1.boothName).toBe('Minja Studio');
    expect(m2.studioAddress).toBe('Jakarta');
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('OwnerService.getPartnerDrilldown uses SQL payment.aggregate instead of unbounded findMany', async () => {
    const paymentFindMany = vi.fn();
    const paymentAggregate = vi
      .fn()
      .mockResolvedValueOnce({ _sum: { grossAmount: 1_000_000 }, _count: { id: 25 } })
      .mockResolvedValueOnce({ _sum: { grossAmount: 400_000 } });

    const prismaMock: any = {
      partner: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'p1',
          name: 'Mitra A',
          email: 'a@example.com',
          phone: null,
          revenueSharePct: 70,
          receiptHeader: null,
          receiptFooter: null,
          isActive: true,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1', location: 'Mall', status: 'ONLINE', paperRemaining: 100, paperRollCapacity: 400, isLocked: false, lastHeartbeat: new Date(), createdAt: new Date() }],
          operators: [],
          vouchers: [],
          packages: [],
        }),
      },
      voucher: { findMany: vi.fn().mockResolvedValue([]) },
      accessCode: { findMany: vi.fn().mockResolvedValue([]) },
      payment: { findMany: paymentFindMany, aggregate: paymentAggregate },
    };

    const ownerSvc = new OwnerService(prismaMock);
    const drill = await ownerSvc.getPartnerDrilldown('p1');
    expect(paymentFindMany).not.toHaveBeenCalled();
    expect(paymentAggregate).toHaveBeenCalledTimes(2);
    expect(drill.financialSummary.totalGrossRevenue).toBe(1_000_000);
    expect(drill.financialSummary.totalPartnerShare).toBe(700_000);
    expect(drill.financialSummary.monthlyGrossRevenue).toBe(400_000);
  });

  it('SessionNameEngine formats dates in WIB (UTC+7) and uses single findFirst query instead of findMany', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'MJA-20261229-0007' });
    const findMany = vi.fn();
    const prismaMock: any = { session: { findFirst, findMany } };

    const engine = new SessionNameEngine(prismaMock);
    // 2026-12-28 18:30 UTC == 2026-12-29 01:30 WIB!
    const wibMidnightDate = new Date('2026-12-28T18:30:00.000Z');
    expect(engine.formatDateToYmd(wibMidnightDate)).toBe('20261229');

    const nextId = await engine.generateNextSessionId({ prefix: 'MJA', date: wibMidnightDate });
    expect(nextId).toBe('MJA-20261229-0008');
    expect(findMany).not.toHaveBeenCalled();
    expect(findFirst).toHaveBeenCalledTimes(1);
  });
});
