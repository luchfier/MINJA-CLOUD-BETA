// tests/financial-p1.test.ts
// Verifikasi perbaikan mesin finansial, timezone WIB, filter mitra/booth, dan anti-truncation 200 baris (100% offline)

import { describe, it, expect, beforeEach } from 'vitest';
import { TransactionEngineService } from '../src/services/transactionEngine.service.js';
import { PartnerService } from '../src/services/partner.service.js';
import { SessionService } from '../src/services/session.service.js';
import { OwnerService } from '../src/services/owner.service.js';
import { OperatorService } from '../src/services/operator.service.js';
import { KioskService } from '../src/services/kiosk.service.js';

describe('Minja Cloud P1 Financial & Query Engine Fixes', () => {
  beforeEach(() => {
    TransactionEngineService.invalidateCache();
  });

  it('getTransactionSummary meneruskan filter partnerId/kioskId, tidak terpotong 200 baris, dan mendukung status SETTLED/SETTLEMENT', async () => {
    // 250 transaksi Partner A (Kiosk A1: Rp 10.000 x 250 = 2.500.000) + 10 transaksi Partner B (Kiosk B1: Rp 50.000 x 10 = 500.000)
    const payments = [
      ...Array.from({ length: 250 }, (_, idx) => ({
        id: `p-a-${idx}`,
        orderId: `ORD-A-${idx}`,
        grossAmount: 10000,
        paymentType: 'qris',
        transactionStatus: 'settlement',
        sessionId: `MJA-20261118-${String(idx + 1).padStart(4, '0')}`,
        createdAt: new Date('2026-11-17T18:30:00.000Z'), // 01:30 WIB tanggal 2026-11-18!
        settlementTime: new Date('2026-11-17T18:30:00.000Z'),
        session: {
          basePrice: 10000,
          additionalPrints: 0,
          kioskId: 'kiosk-a1',
          package: { name: 'Paket A' },
          accessCode: null,
          kiosk: { partnerId: 'partner-a', code: 'MJA-A1', name: 'Booth A1', partner: { name: 'Mitra A' } },
        },
      })),
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `p-b-${idx}`,
        orderId: `ORD-B-${idx}`,
        grossAmount: 50000,
        paymentType: 'qris',
        transactionStatus: 'settlement',
        sessionId: `MJB-20261118-${String(idx + 1).padStart(4, '0')}`,
        createdAt: new Date('2026-11-18T10:00:00.000Z'),
        settlementTime: new Date('2026-11-18T10:00:00.000Z'),
        session: {
          basePrice: 50000,
          additionalPrints: 0,
          kioskId: 'kiosk-b1',
          package: { name: 'Paket B' },
          accessCode: null,
          kiosk: { partnerId: 'partner-b', code: 'MJA-B1', name: 'Booth B1', partner: { name: 'Mitra B' } },
        },
      })),
    ];

    const matchesWhere = (p: any, where: any): boolean => {
      if (!where) return true;
      if (where.session?.kiosk?.partnerId && p.session?.kiosk?.partnerId !== where.session.kiosk.partnerId) {
        return false;
      }
      if (where.session?.kioskId && p.session?.kioskId !== where.session.kioskId) {
        return false;
      }
      if (Array.isArray(where.AND)) {
        for (const cond of where.AND) {
          if (!matchesWhere(p, cond)) return false;
          if (Array.isArray(cond.OR)) {
            const ok = cond.OR.some((branch: any) => {
              if (branch.settlementTime?.gte || branch.settlementTime?.lte) {
                const t = p.settlementTime ? new Date(p.settlementTime).getTime() : NaN;
                if (Number.isNaN(t)) return false;
                if (branch.settlementTime.gte && t < new Date(branch.settlementTime.gte).getTime()) return false;
                if (branch.settlementTime.lte && t > new Date(branch.settlementTime.lte).getTime()) return false;
                return true;
              }
              if (branch.createdAt?.gte || branch.createdAt?.lte) {
                if (branch.settlementTime === null && p.settlementTime !== null) return false;
                const t = new Date(p.createdAt).getTime();
                if (branch.createdAt.gte && t < new Date(branch.createdAt.gte).getTime()) return false;
                if (branch.createdAt.lte && t > new Date(branch.createdAt.lte).getTime()) return false;
                return true;
              }
              return true;
            });
            if (!ok) return false;
          }
        }
      }
      return true;
    };

    const prismaMock = {
      payment: {
        findMany: async ({ where }: any = {}) => payments.filter((p) => matchesWhere(p, where)),
        count: async ({ where }: any = {}) => payments.filter((p) => matchesWhere(p, where)).length,
        aggregate: async ({ where }: any = {}) => {
          const filtered = payments.filter((p) => matchesWhere(p, where));
          return {
            _sum: { grossAmount: filtered.reduce((sum, p) => sum + (p.grossAmount || 0), 0) },
            _count: { id: filtered.length },
          };
        },
      },
      auditLog: { findMany: async () => [] },
    };

    const engine = new TransactionEngineService(prismaMock as any);

    // 1. Summary Partner A (harus 250 x 10.000 = 2.500.000, bukan jaringan 3.000.000 dan bukan terpotong 200!)
    const summaryPartnerA = await engine.getTransactionSummary({
      partnerId: 'partner-a',
      dateMode: 'today',
      selectedDate: '2026-11-18',
    });

    expect(summaryPartnerA.totalTransactions).toBe(250);
    expect(summaryPartnerA.totalGrossRevenue).toBe(2_500_000);
    // 2026-11-17T18:30Z = 01:30 WIB tanggal 2026-11-18 -> harus masuk period 2026-11-18!
    expect(summaryPartnerA.periodTransactionsCount).toBe(250);
    expect(summaryPartnerA.periodGrossRevenue).toBe(2_500_000);

    // 2. CSV Export tidak boleh terpotong di 200 baris
    const csv = await engine.exportTransactionsCsv({ partnerId: 'partner-a' });
    const lines = csv.split('\r\n');
    expect(lines.length).toBe(251); // 1 header + 250 data rows

    // 3. Filter status 'SETTLED' maupun 'SETTLEMENT' mengembalikan hasil yang identik
    const settledAlias = await engine.getCategorizedTransactions({ status: 'SETTLED', limit: 10 });
    const settlementExact = await engine.getCategorizedTransactions({ status: 'SETTLEMENT', limit: 10 });
    expect(settledAlias.total).toBe(260);
    expect(settlementExact.total).toBe(260);
  });

  it('PartnerService.getPartnerTransactions mempertahankan status SETTLED & search bersamaan (AND[OR, OR])', async () => {
    let capturedWhere: any = null;
    const prismaMock = {
      partner: {
        findUnique: async () => ({
          id: 'p1',
          revenueSharePct: 70,
          kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1' }],
        }),
      },
      session: {
        count: async ({ where }: any) => {
          capturedWhere = where;
          return 0;
        },
        findMany: async () => [],
      },
    };

    const service = new PartnerService(prismaMock as any);
    await service.getPartnerTransactions('p1', {
      status: 'SETTLED',
      search: 'MINJA',
    });

    expect(capturedWhere).toBeDefined();
    expect(Array.isArray(capturedWhere.AND)).toBe(true);
    expect(capturedWhere.AND.length).toBe(2);
    expect(capturedWhere.AND[0].OR).toBeDefined();
    expect(capturedWhere.AND[1].OR).toBeDefined();
  });

  it('PartnerService.getPartnerFinancialAnalytics tidak double-counting extraPrints & menghitung diskon', async () => {
    const mockSessions = [
      {
        id: 's1',
        kioskId: 'k1',
        basePrice: 50000,
        additionalPrints: 1,
        additionalPrintCost: 15000,
        totalPrice: 55000, // 50.000 paket + 15.000 cetak - 10.000 voucher = 55.000
        photosPrinted: 3,
        createdAt: new Date(),
        package: { id: 'pkg1', name: 'Standard', price: 50000 },
        kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
        accessCode: null,
        payments: [{ id: 'pay1', paymentType: 'qris', grossAmount: 55000, orderId: 'ORD-1', transactionStatus: 'settlement' }],
      },
    ];

    const prismaMock = {
      partner: {
        findUnique: async () => ({
          id: 'p1',
          name: 'Mitra 1',
          revenueSharePct: 70,
          kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1', status: 'ONLINE', paperRemaining: 400, paperRollCapacity: 400 }],
        }),
      },
      session: {
        findMany: async () => mockSessions,
        aggregate: async () => ({ _sum: { totalPrice: 55000 } }),
      },
    };

    const service = new PartnerService(prismaMock as any);
    const analytics = await service.getPartnerFinancialAnalytics('p1', { period: 'today' });

    const breakdownSum =
      analytics.breakdown.qris.totalAmount +
      analytics.breakdown.cashDesk.totalAmount +
      analytics.breakdown.cashPass.totalAmount +
      analytics.breakdown.extraPrints.totalAmount;

    expect(analytics.summary.grossRevenue).toBe(55000);
    expect(breakdownSum).toBe(analytics.summary.grossRevenue);
    expect(analytics.breakdown.extraPrints.totalAmount).toBe(15000);
    expect(analytics.breakdown.qris.totalAmount).toBe(40000);
    expect(analytics.breakdown.voucherPromo.count).toBe(1);
    expect(analytics.breakdown.voucherPromo.discountSavings).toBe(10000);
  });

  it('SessionService.completeSession menyimpan basePrice Lazy Sync, PROMO_FREE, backdate offline settlementTime, idempotent extraPrints, dan AuditLog', async () => {
    const createdSessions: any[] = [];
    const upsertedPayments: any[] = [];
    const createdAudits: any[] = [];
    let currentExistingSession: any = null;

    const prismaMock = {
      session: {
        findUnique: async () => currentExistingSession,
        create: async ({ data }: any) => {
          const rec = {
            ...data,
            createdAt: data.createdAt || new Date(),
            expiresAt: data.expiresAt || new Date(Date.now() + 3600_000),
            package: null,
            payments: [],
          };
          createdSessions.push(rec);
          currentExistingSession = rec;
          return rec;
        },
        update: async ({ data }: any) => {
          currentExistingSession = {
            ...currentExistingSession,
            ...data,
            package: null,
            payments: upsertedPayments.map((u) => ({ ...u.create })),
          };
          return currentExistingSession;
        },
      },
      package: { findUnique: async () => null },
      kiosk: {
        findFirst: async () => ({ id: 'kiosk-1' }),
        findUnique: async () => ({ id: 'kiosk-1', disabledPackageIds: [], paperRemaining: 400 }),
      },
      payment: {
        findUnique: async () => null,
        upsert: async (args: any) => {
          upsertedPayments.push(args);
          return args.create;
        },
      },
      auditLog: {
        create: async ({ data }: any) => {
          createdAudits.push(data);
          return data;
        },
      },
      photo: { upsert: async () => ({}) },
    };

    const service = new SessionService(prismaMock as any, {} as any);

    const settledTimeMain = '2026-11-18T10:00:00.000Z';
    const settledTimeExtra = '2026-11-18T10:05:00.000Z';

    await service.completeSession(
      'MJA1-20261118-0001',
      {
        shotsTaken: 4,
        photosSelected: 2,
        photosPrinted: 2,
        packageName: 'Paket Populer',
        settledPayments: [
          {
            orderId: 'ORDER-MAIN-1',
            grossAmount: 35000,
            basePrice: 50000,
            discountAmount: 15000,
            voucherCode: 'HEMAT15',
            paymentMethod: 'CASH',
            cashierName: 'Kasir Budi',
            cashierNote: 'Pelanggan VIP',
            settlementTime: settledTimeMain,
          },
          {
            orderId: 'ORDER-EXT-2',
            grossAmount: 15000,
            paymentMethod: 'CASH',
            printCopies: 1,
            cashierName: 'Kasir Budi',
            settlementTime: settledTimeExtra,
          },
        ],
      },
      'kiosk-1'
    );

    expect(createdSessions.length).toBe(1);
    expect(createdSessions[0].basePrice).toBe(50000);
    expect(createdSessions[0].totalPrice).toBe(50000);
    expect(createdSessions[0].additionalPrints).toBe(1);
    expect(createdSessions[0].additionalPrintCost).toBe(15000);
    expect(createdSessions[0].createdAt.toISOString()).toBe(settledTimeMain);
    expect(createdSessions[0].completedAt.toISOString()).toBe(settledTimeMain);

    expect(upsertedPayments.length).toBe(2);
    expect(upsertedPayments[0].create.createdAt.toISOString()).toBe(settledTimeMain);
    expect(upsertedPayments[0].create.settlementTime.toISOString()).toBe(settledTimeMain);
    expect(createdAudits.length).toBe(2);
    expect(createdAudits[0].action).toBe('VOUCHER_APPLIED');
    expect(createdAudits[0].details.voucherCode).toBe('HEMAT15');
    expect(createdAudits[0].details.discountAmount).toBe(15000);
    expect(createdAudits[0].details.cashierName).toBe('Kasir Budi');

    // Retry idempotency: ulangi completeSession saat ORDER-EXT-2 sudah settled -> additionalPrints & audit tidak berlipat
    currentExistingSession.payments = [
      { orderId: 'ORDER-MAIN-1', grossAmount: 35000, paymentType: 'cash', transactionStatus: 'settlement' },
      { orderId: 'ORDER-EXT-2', grossAmount: 15000, paymentType: 'cash', transactionStatus: 'settlement' },
    ];
    await service.completeSession(
      'MJA1-20261118-0001',
      {
        shotsTaken: 4,
        photosSelected: 2,
        photosPrinted: 2,
        settledPayments: [
          {
            orderId: 'ORDER-MAIN-1',
            grossAmount: 35000,
            basePrice: 50000,
            discountAmount: 15000,
            voucherCode: 'HEMAT15',
            paymentMethod: 'CASH',
            cashierName: 'Kasir Budi',
            settlementTime: settledTimeMain,
          },
          {
            orderId: 'ORDER-EXT-2',
            grossAmount: 15000,
            paymentMethod: 'CASH',
            printCopies: 1,
            cashierName: 'Kasir Budi',
            settlementTime: settledTimeExtra,
          },
        ],
      },
      'kiosk-1'
    );
    expect(currentExistingSession.additionalPrints).toBe(1);
    expect(createdAudits.length).toBe(2);

    // Uji PROMO_FREE (diskon 100% Rp 0)
    currentExistingSession = null;
    await service.completeSession(
      'MJA1-20261118-0002',
      {
        shotsTaken: 4,
        photosSelected: 2,
        photosPrinted: 1,
        packageName: 'Paket Gratis',
        settledPayments: [
          {
            orderId: 'ORDER-FREE-1',
            grossAmount: 0,
            basePrice: 35000,
            discountAmount: 35000,
            voucherCode: 'FREE100',
            paymentMethod: 'PROMO_FREE',
            settlementTime: '2026-11-18T12:00:00.000Z',
          },
        ],
      },
      'kiosk-1'
    );
    expect(createdSessions[1].basePrice).toBe(35000);
    expect(createdSessions[1].totalPrice).toBe(0);
    expect(upsertedPayments[upsertedPayments.length - 1].create.paymentType).toBe('promo_free');
    expect(createdAudits[createdAudits.length - 1].details.voucherCode).toBe('FREE100');
  });

  it('TransactionEngineService & OwnerService menyamakan EXTPASS, backdate settlementTime WIB, PROMO_FREE, dan cashierName', async () => {
    // Gunakan tanggal WIB tetap 2026-11-18
    const payments = [
      {
        id: 'p-1',
        orderId: 'ORDER-QRIS-1',
        grossAmount: 35000,
        paymentType: 'qris',
        transactionStatus: 'settlement',
        sessionId: 'MJA1-20261118-0001',
        // Simulasi outbox offline: createdAt baru tersinkron tgl 20, settlementTime asli tgl 18 WIB!
        createdAt: new Date('2026-11-20T05:00:00.000Z'),
        settlementTime: new Date('2026-11-18T10:00:00.000Z'),
        session: {
          basePrice: 50000,
          additionalPrints: 1,
          kioskId: 'k1',
          packageName: 'Paket A',
          package: null,
          accessCode: null,
          kiosk: { partnerId: 'p1', code: 'MJA1', name: 'Booth 1', partner: { name: 'Mitra 1' } },
        },
      },
      {
        id: 'p-2',
        orderId: 'ORDER-EXTPASS-1',
        grossAmount: 15000,
        paymentType: 'cash_access_code',
        transactionStatus: 'settlement',
        sessionId: 'MJA1-20261118-0001',
        createdAt: new Date('2026-11-18T10:05:00.000Z'),
        settlementTime: new Date('2026-11-18T10:05:00.000Z'),
        session: {
          basePrice: 50000,
          additionalPrints: 1,
          kioskId: 'k1',
          packageName: 'Paket A',
          package: null,
          accessCode: null,
          kiosk: { partnerId: 'p1', code: 'MJA1', name: 'Booth 1', partner: { name: 'Mitra 1' } },
        },
      },
      {
        id: 'p-3',
        orderId: 'ORDER-FREE-1',
        grossAmount: 0,
        paymentType: 'promo_free',
        transactionStatus: 'settlement',
        sessionId: 'MJA1-20261118-0002',
        createdAt: new Date('2026-11-18T11:00:00.000Z'),
        settlementTime: new Date('2026-11-18T11:00:00.000Z'),
        session: {
          basePrice: 35000,
          additionalPrints: 0,
          kioskId: 'k1',
          packageName: 'Paket Gratis',
          package: null,
          accessCode: null,
          kiosk: { partnerId: 'p1', code: 'MJA1', name: 'Booth 1', partner: { name: 'Mitra 1' } },
        },
      },
      {
        id: 'p-4',
        orderId: 'ORDER-CASH-1',
        grossAmount: 40000,
        paymentType: 'cash',
        transactionStatus: 'settlement',
        sessionId: 'MJA1-20261118-0003',
        createdAt: new Date('2026-11-18T11:30:00.000Z'),
        settlementTime: new Date('2026-11-18T11:30:00.000Z'),
        session: {
          basePrice: 40000,
          additionalPrints: 0,
          kioskId: 'k1',
          packageName: 'Paket Tunai',
          package: null,
          accessCode: null,
          kiosk: { partnerId: 'p1', code: 'MJA1', name: 'Booth 1', partner: { name: 'Mitra 1' } },
        },
      },
    ];

    const auditLogs = [
      {
        details: {
          orderId: 'ORDER-CASH-1',
          sessionId: 'MJA1-20261118-0003',
          cashierName: 'Kasir Ani',
          operatorId: 'Kasir Ani',
        },
      },
      {
        details: {
          orderId: 'ORDER-FREE-1',
          sessionId: 'MJA1-20261118-0002',
          voucherCode: 'FREE100',
          discountAmount: 35000,
        },
      },
    ];

    let capturedOwnerPaymentsWhere: any = null;
    const filterByDateWhere = (list: any[], where: any) => {
      if (!where || !Array.isArray(where.AND)) return list;
      return list.filter((p) =>
        where.AND.every((cond: any) => {
          if (!Array.isArray(cond.OR)) return true;
          return cond.OR.some((branch: any) => {
            if (branch.settlementTime?.gte || branch.settlementTime?.lte) {
              const t = p.settlementTime ? new Date(p.settlementTime).getTime() : NaN;
              if (Number.isNaN(t)) return false;
              if (branch.settlementTime.gte && t < new Date(branch.settlementTime.gte).getTime()) return false;
              if (branch.settlementTime.lte && t > new Date(branch.settlementTime.lte).getTime()) return false;
              return true;
            }
            if (branch.createdAt?.gte || branch.createdAt?.lte) {
              if (branch.settlementTime === null && p.settlementTime !== null) return false;
              const t = new Date(p.createdAt).getTime();
              if (branch.createdAt.gte && t < new Date(branch.createdAt.gte).getTime()) return false;
              if (branch.createdAt.lte && t > new Date(branch.createdAt.lte).getTime()) return false;
              return true;
            }
            return true;
          });
        })
      );
    };

    const prismaMock = {
      payment: {
        findMany: async ({ where }: any = {}) => {
          if (where?.AND) {
            capturedOwnerPaymentsWhere = where;
          }
          return filterByDateWhere(payments, where);
        },
        count: async ({ where }: any = {}) => filterByDateWhere(payments, where).length,
        aggregate: async ({ where }: any = {}) => {
          const paid = filterByDateWhere(payments, where).filter(
            (p) => p.transactionStatus === 'settlement' && p.grossAmount > 0
          );
          return {
            _sum: { grossAmount: paid.reduce((s, p) => s + p.grossAmount, 0) },
            _count: { id: paid.length },
          };
        },
      },
      auditLog: { findMany: async () => auditLogs },
      partner: {
        findMany: async () => [
          {
            id: 'p1',
            name: 'Mitra 1',
            email: 'm@example.com',
            revenueSharePct: 70,
            kiosks: [{ id: 'k1', code: 'MJA1', name: 'Booth 1', status: 'ONLINE', paperRemaining: 400, paperRollCapacity: 400, partnerId: 'p1' }],
          },
        ],
      },
      kiosk: {
        findMany: async () => [
          {
            id: 'k1',
            code: 'MJA1',
            name: 'Booth 1',
            status: 'ONLINE',
            paperRemaining: 400,
            paperRollCapacity: 400,
            partnerId: 'p1',
            partner: { id: 'p1', name: 'Mitra 1', revenueSharePct: 70 },
          },
        ],
      },
      session: {
        findMany: async () => [{ totalPrints: 2 }, { totalPrints: 1 }, { totalPrints: 1 }],
      },
    };

    const engine = new TransactionEngineService(prismaMock as any);
    const listRes = await engine.getCategorizedTransactions({ dateMode: 'today', selectedDate: '2026-11-18', limit: 20 });
    const summaryRes = await engine.getTransactionSummary({ dateMode: 'today', selectedDate: '2026-11-18' });

    const extPassItem = listRes.items.find((i) => i.orderId === 'ORDER-EXTPASS-1');
    const cashItem = listRes.items.find((i) => i.orderId === 'ORDER-CASH-1');
    const promoItem = listRes.items.find((i) => i.orderId === 'ORDER-FREE-1');

    expect(extPassItem?.category).toBe('EXTRA_PRINTS');
    expect(cashItem?.cashierName).toBe('Kasir Ani');
    expect(promoItem?.category).toBe('VOUCHER_PROMO');
    expect(promoItem?.discountAmount).toBe(35000);

    // Delayed outbox ORDER-QRIS-1 tidak boleh nyasar ke tanggal 20 Nov
    const listNov20 = await engine.getCategorizedTransactions({ dateMode: 'today', selectedDate: '2026-11-20', limit: 20 });
    expect(listNov20.items.length).toBe(0);

    // Summary konsisten: 35.000 + 15.000 + 40.000 = 90.000; 3 transaksi berbayar; diskon 15.000 + 35.000 = 50.000
    expect(summaryRes.periodGrossRevenue).toBe(90000);
    expect(summaryRes.periodTransactionsCount).toBe(3);
    expect(summaryRes.breakdown.extraPrints.totalRevenue).toBe(15000);
    expect(summaryRes.breakdown.voucherPromo.totalDiscountGiven).toBe(50000);

    const ownerService = new OwnerService(prismaMock as any);
    const ownerAnalytics = await ownerService.getNetworkFinancialAnalytics({
      period: 'custom',
      startDate: '2026-11-18',
      endDate: '2026-11-18',
    });

    expect(capturedOwnerPaymentsWhere.AND[0].OR[0].settlementTime).toBeDefined();
    expect(ownerAnalytics.summary.grossRevenue).toBe(90000);
    expect(ownerAnalytics.summary.transactionsCount).toBe(3);
    expect(ownerAnalytics.summary.voucherDiscountsTotal).toBe(50000);
    expect(ownerAnalytics.breakdownByChannel.extraPrints.total).toBe(15000);
    expect(ownerAnalytics.breakdownByChannel.qris.total).toBe(35000);
    expect(ownerAnalytics.breakdownByChannel.cashDesk.total).toBe(40000);
  });

  it('PartnerService mengklasifikasikan multi-payment (QRIS + extra CASH) secara terpisah dan membedakan PROMO_FREE dari TEST_BYPASS', async () => {
    const mockSessions = [
      {
        id: 's-mixed',
        kioskId: 'k1',
        state: 'COMPLETED',
        basePrice: 50000,
        additionalPrints: 1,
        additionalPrintCost: 15000,
        totalPrice: 50000, // 35.000 QRIS + 15.000 extra CASH (setelah diskon voucher Rp 15.000)
        photosPrinted: 3,
        createdAt: new Date('2026-11-18T10:00:00.000Z'),
        package: { id: 'pkg1', name: 'Standard', price: 50000 },
        kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
        accessCode: null,
        payments: [
          { id: 'pay1', paymentType: 'qris', grossAmount: 35000, orderId: 'ORDER-MIX-1', transactionStatus: 'settlement' },
          { id: 'pay2', paymentType: 'cash', grossAmount: 15000, orderId: 'ORDER-EXT-2', transactionStatus: 'settlement' },
        ],
      },
      {
        id: 's-free',
        kioskId: 'k1',
        state: 'COMPLETED',
        basePrice: 35000,
        additionalPrints: 0,
        additionalPrintCost: 0,
        totalPrice: 0,
        photosPrinted: 1,
        createdAt: new Date('2026-11-18T11:00:00.000Z'),
        package: { id: 'pkg1', name: 'Promo', price: 35000 },
        kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
        accessCode: null,
        payments: [{ id: 'pay3', paymentType: 'promo_free', grossAmount: 0, orderId: 'ORDER-FREE-1', transactionStatus: 'settlement' }],
      },
      {
        id: 's-bypass',
        kioskId: 'k1',
        state: 'COMPLETED',
        basePrice: 0,
        additionalPrints: 0,
        additionalPrintCost: 0,
        totalPrice: 0,
        photosPrinted: 2,
        createdAt: new Date('2026-11-18T12:00:00.000Z'),
        package: { id: 'pkg1', name: 'Standard', price: 50000 },
        kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
        accessCode: null,
        payments: [{ id: 'pay4', paymentType: 'TEST_BYPASS', grossAmount: 0, orderId: 'TEST-BYPASS-1', transactionStatus: 'settlement' }],
      },
    ];

    const prismaMock = {
      partner: {
        findUnique: async () => ({
          id: 'p1',
          name: 'Mitra 1',
          revenueSharePct: 70,
          kiosks: [{ id: 'k1', code: 'MJA-01', name: 'Booth 1', status: 'ONLINE', paperRemaining: 400, paperRollCapacity: 400 }],
        }),
      },
      session: {
        count: async () => mockSessions.length,
        findMany: async () => mockSessions,
        aggregate: async () => ({ _sum: { totalPrice: 50000 } }),
      },
    };

    const service = new PartnerService(prismaMock as any);
    const analytics = await service.getPartnerFinancialAnalytics('p1', {
      period: 'custom',
      startDate: '2026-11-18',
      endDate: '2026-11-18',
    });

    const breakdownSum =
      analytics.breakdown.qris.totalAmount +
      analytics.breakdown.cashDesk.totalAmount +
      analytics.breakdown.cashPass.totalAmount +
      analytics.breakdown.extraPrints.totalAmount;

    expect(analytics.summary.grossRevenue).toBe(50000);
    expect(breakdownSum).toBe(analytics.summary.grossRevenue);
    expect(analytics.breakdown.qris.totalAmount).toBe(35000);
    expect(analytics.breakdown.extraPrints.totalAmount).toBe(15000);
    expect(analytics.breakdown.cashDesk.totalAmount).toBe(0);
    expect(analytics.summary.totalSessions).toBe(1);
    // 15.000 dari s-mixed + 35.000 dari s-free = 50.000
    expect(analytics.summary.totalDiscountGiven).toBe(50000);
    // Hanya kertas komersial (s-mixed: 3 + s-free: 1 = 4), s-bypass (2) dikecualikan
    expect(analytics.summary.totalPaperUsed).toBe(4);

    const txList = await service.getPartnerTransactions('p1', {});
    const freeRow = txList.items.find((i: any) => i.sessionId === 's-free');
    const bypassRow = txList.items.find((i: any) => i.sessionId === 's-bypass');
    expect(freeRow?.isTest).toBe(false);
    expect(freeRow?.paymentMethod).toBe('Voucher Promo (100%)');
    expect(bypassRow?.isTest).toBe(true);
    expect(bypassRow?.paymentMethod).toBe('Bypass (Mode Test)');
  });

  it('OperatorService.getOperatorShiftSummary mengecualikan kode PASS berstatus REVOKED dari total kas dan hitungan', async () => {
    const prismaMock = {
      operator: { findUnique: async () => ({ id: 'op-1', name: 'Kasir 1' }) },
      accessCode: {
        findMany: async () => [
          { id: 'c1', status: 'USED', amount: 50000, type: 'NEW_SESSION', extraPrints: 0, expiresAt: new Date(Date.now() + 60_000) },
          { id: 'c2', status: 'ACTIVE', amount: 40000, type: 'NEW_SESSION', extraPrints: 0, expiresAt: new Date(Date.now() + 60_000) },
          { id: 'c3', status: 'REVOKED', amount: 100000, type: 'EXTRA_PRINT', extraPrints: 2, expiresAt: new Date(Date.now() + 60_000) },
        ],
      },
    };

    const opService = new OperatorService(prismaMock as any);
    const shift = await opService.getOperatorShiftSummary('op-1');

    expect(shift.totalCashAmount).toBe(90000);
    expect(shift.totalPasses).toBe(2);
    expect(shift.usedPasses).toBe(1);
    expect(shift.activePasses).toBe(1);
    expect(shift.extraPrintsCount).toBe(0);
  });

  it('KioskService.listKiosks & getKioskById menerapkan filter settled & anti-TEST_BYPASS yang konsisten', async () => {
    let capturedGroupWhere: any = null;
    let capturedCountWhere: any = null;
    const mockKiosk = {
      id: 'k1',
      code: 'MJA-01',
      name: 'Booth 1',
      location: 'Mall A',
      partnerId: 'p1',
      status: 'ONLINE',
      isLocked: false,
      lastHeartbeat: new Date(),
      paperRemaining: 400,
      paperRollCapacity: 400,
      cameraStatus: 'OK',
      printerStatus: 'OK',
      disabledPackageIds: [],
      apiKey: 'mja_kiosk_live_1234',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const prismaMock = {
      kiosk: {
        findMany: async () => [mockKiosk],
        findUnique: async () => mockKiosk,
      },
      session: {
        groupBy: async ({ where }: any) => {
          capturedGroupWhere = where;
          return [];
        },
        count: async ({ where }: any) => {
          capturedCountWhere = where;
          return 0;
        },
        aggregate: async () => ({ _sum: { totalPrice: 0 } }),
      },
    };

    const kioskService = new KioskService(prismaMock as any);
    await kioskService.listKiosks();
    await kioskService.getKioskById('k1');

    for (const whereObj of [capturedGroupWhere, capturedCountWhere]) {
      expect(whereObj.totalPrice).toEqual({ gt: 0 });
      expect(whereObj.payments?.none?.paymentType?.in).toEqual(['TEST_BYPASS', 'test_bypass', 'BYPASS_PARTNER']);
      expect(Array.isArray(whereObj.OR)).toBe(true);
    }
  });
});

