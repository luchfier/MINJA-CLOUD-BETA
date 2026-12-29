// tests/deep-audit-phase3-ops.test.ts
// Offline regression tests untuk Deep Audit Fase 3 (Akurasi Finansial, DOKU Edge Cases, & Operasional Owner/Partner/Operator):
// - C-K1: TransactionEngineService dateMode 'custom' & 'all' tidak pernah dibajak oleh selectedMonth
// - C-T2 & C-T7: OwnerService memilih disabledPackageIds untuk criticalPaperAlerts & tidak salah golongkan QRIS+EXTRA_PRINT jadi CASH_PASS
// - C-S13: DokuService 1x auto-refresh B2B token pada 401, safe paidTime/amount guard, & 1x final query sebelum local expire
// - C-T3: PartnerService.updateKioskPaper menginvalidasi heartbeatKioskCache
// - D-T2: PartnerService.remoteBypassKiosk menolak menimpa payment settlement, bebas double-dispense, & mencatat AuditLog
// - D-T4: delete/revoke/extendPartnerPass atomic conditional + melarang extend PASS REVOKED
// - D-T5: Voucher validFrom/validUntil YYYY-MM-DD diparsing sebagai WIB (00:00 / 23:59:59.999+07:00) & validUntil >= validFrom
// - E-K2: Operator generateCashPass wajib catatan untuk Rp 0/diskon + redeemAccessCode sinkron penuh kuota paket
// - E-T3 & E-T8: getOperatorShiftSummary mengembalikan sessionCashAmount & extraPrintCashAmount >50 tiket + photos orderBy shotNumber
// - E-T5: redeemExtraPrintAccessCode memakai atomic { increment } & usedSessionId=null + completeSession 1-to-1 extra-print dedupe

import crypto from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { reloadEnv } from '../src/config/env.js';
import { TransactionEngineService } from '../src/services/transactionEngine.service.js';
import { OwnerService } from '../src/services/owner.service.js';
import { DokuService } from '../src/services/doku.service.js';
import { PartnerService } from '../src/services/partner.service.js';
import { KioskService, invalidateKioskHeartbeatCache } from '../src/services/kiosk.service.js';
import { VoucherService } from '../src/services/voucher.service.js';
import { createVoucherSchema } from '../src/schemas/voucher.schema.js';
import { OperatorService } from '../src/services/operator.service.js';
import { AccessCodeService } from '../src/services/accessCode.service.js';
import { SessionService } from '../src/services/session.service.js';
import { popRemoteCommands } from '../src/utils/remoteCommandQueue.util.js';

const { privateKey: TEST_PRIVATE_PEM } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

describe('Deep Audit Fase 3 — Finansial, DOKU & Operasional Portal (100% Offline)', () => {
  beforeEach(() => {
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
    process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
    process.env['NODE_ENV'] = 'test';
    process.env['DOKU_CLIENT_ID'] = 'BRN-TEST-P3';
    process.env['DOKU_SECRET_KEY'] = 'SK-TEST-P3-SECRET';
    process.env['DOKU_PRIVATE_KEY'] = TEST_PRIVATE_PEM;
    process.env['DOKU_PRIVATE_KEY_PATH'] = '';
    process.env['DOKU_MERCHANT_ID'] = '2997';
    process.env['DOKU_IS_PRODUCTION'] = 'false';
    reloadEnv();
    DokuService.clearCachesForTesting();
    TransactionEngineService.invalidateCache();
    invalidateKioskHeartbeatCache();
  });

  it('C-K1: TransactionEngineService menghormati dateMode custom & all meskipun selectedMonth ikut terkirim', async () => {
    let capturedWhere: any = null;
    const prismaMock: any = {
      payment: {
        findMany: vi.fn(async ({ where }: any) => {
          capturedWhere = where;
          return [];
        }),
        count: vi.fn(async () => 0),
        aggregate: vi.fn(async () => ({ _sum: { grossAmount: 0 }, _count: 0 })),
      },
      session: {
        count: vi.fn(async () => 0),
      },
      auditLog: {
        findMany: vi.fn(async () => []),
      },
    };

    const engine = new TransactionEngineService(prismaMock);

    // 1. dateMode: 'all' dengan selectedMonth liar -> TIDAK BOLEH menyaring tanggal (Semua Waktu)
    await engine.getCategorizedTransactions({
      dateMode: 'all',
      selectedMonth: '2026-12',
      page: 1,
      limit: 10,
    });
    expect(JSON.stringify(capturedWhere)).not.toContain('settlementTime');

    // 2. dateMode: 'custom' lintas bulan (2026-10-01 s/d 2026-11-15) dengan selectedMonth '2026-12'
    await engine.getCategorizedTransactions({
      dateMode: 'custom',
      selectedMonth: '2026-12',
      startDate: '2026-10-01',
      endDate: '2026-11-15',
      page: 1,
      limit: 10,
    });
    const whereJson = JSON.stringify(capturedWhere);
    expect(whereJson).toContain('2026-09-30T17:00:00.000Z'); // 2026-10-01 00:00 WIB
    expect(whereJson).toContain('2026-11-15T16:59:59.999Z'); // 2026-11-15 23:59:59.999 WIB
  });

  it('C-T2 & C-T7: OwnerService menyertakan disabledPackageIds di select & sesi QRIS + EXTRA_PRINT tetap masuk kanal QRIS', async () => {
    let capturedKioskSelect: any = null;
    const now = new Date();
    const prismaMock: any = {
      partner: { findMany: async () => [] },
      kiosk: {
        findMany: vi.fn(async ({ select }: any) => {
          capturedKioskSelect = select;
          return [
            {
              id: 'k-1',
              code: 'MJA-01',
              name: 'Booth 1',
              status: 'ONLINE',
              isLocked: false,
              lastHeartbeat: now,
              paperRemaining: 15,
              paperRollCapacity: 400,
              disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
              partnerId: 'p-1',
              partner: { id: 'p-1', name: 'Mitra 1', revenueSharePct: 70 },
            },
          ];
        }),
      },
      payment: {
        findMany: async () => [
          {
            grossAmount: 35000,
            orderId: 'MJA-QRIS-001',
            paymentType: 'qris',
            settlementTime: now,
            createdAt: now,
            session: {
              kioskId: 'k-1',
              basePrice: 35000,
              // Simulasi sesi QRIS yang sempat tertaut accessCode EXTRA_PRINT
              accessCode: { id: 'ac-ext-1', type: 'EXTRA_PRINT' },
            },
          },
          {
            grossAmount: 15000,
            orderId: 'CASH-EXT-001',
            paymentType: 'cash_access_code',
            settlementTime: now,
            createdAt: now,
            session: {
              kioskId: 'k-1',
              basePrice: 35000,
              accessCode: { id: 'ac-ext-1', type: 'EXTRA_PRINT' },
            },
          },
        ],
      },
      session: { findMany: async () => [{ totalPrints: 2, createdAt: now }] },
    };

    const owner = new OwnerService(prismaMock);
    const analytics = await owner.getNetworkFinancialAnalytics({ period: 'today' });

    expect(capturedKioskSelect?.disabledPackageIds).toBe(true);
    expect(analytics.criticalPaperAlerts).toHaveLength(1);
    expect(analytics.breakdownByChannel.qris.total).toBe(35000);
    expect(analytics.breakdownByChannel.qris.count).toBe(1);
    expect(analytics.breakdownByChannel.cashPass.total).toBe(0);
    expect(analytics.breakdownByChannel.extraPrints.total).toBe(15000);
  });

  it('C-S13: DokuService auto-refresh token pada 401, menolak nominal query mismatch, & cek final DOKU sebelum expire lokal', async () => {
    let tokenCalls = 0;
    let qrCalls = 0;
    let queryCalls = 0;
    let queryBehavior: 'mismatch' | 'settled_bad_date' = 'mismatch';

    const mockFetch: typeof fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/access-token/b2b')) {
        tokenCalls++;
        return new Response(
          JSON.stringify({ accessToken: `tok_${tokenCalls}`, expiresIn: '900' }),
          { status: 200 }
        );
      }
      if (url.includes('/qr/qr-mpm-generate')) {
        qrCalls++;
        // Panggilan pertama balas 401 (token kedaluwarsa di sisi DOKU) -> harus otomatis refresh & retry 1x!
        if (qrCalls === 1) {
          return new Response(JSON.stringify({ responseMessage: 'Unauthorized' }), { status: 401 });
        }
        expect(init?.headers?.Authorization).toBe('Bearer tok_2');
        return new Response(
          JSON.stringify({ responseCode: '2004700', referenceNo: 'REF-1', qrContent: '00020101MOCK' }),
          { status: 200 }
        );
      }
      if (url.includes('/qr/qr-mpm-query')) {
        queryCalls++;
        if (queryBehavior === 'mismatch') {
          return new Response(
            JSON.stringify({
              latestTransactionStatus: '00',
              amount: { value: '1000.00', currency: 'IDR' },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            latestTransactionStatus: '00',
            paidTime: 'not-a-valid-date-string',
            amount: { value: '35000.00', currency: 'IDR' },
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as any;

    const svc = new DokuService(undefined, mockFetch);
    const charge = await svc.createQrisCharge({
      orderId: 'ORD-401-RETRY',
      grossAmount: 35000,
    });
    expect(charge.success).toBe(true);
    expect(tokenCalls).toBe(2);
    expect(qrCalls).toBe(2);

    // Paksa order seolah sudah melewati expiryTimeMs lokal
    const cached = DokuService.getCachedOrder('ORD-401-RETRY')!;
    cached.expiryTimeMs = Date.now() - 1000;

    // 1. Jika query DOKU mengembalikan nominal tidak cocok -> tolak settlement, jatuh ke expire lokal
    queryBehavior = 'mismatch';
    const res1 = await svc.getOrderStatus('ORD-401-RETRY');
    expect(queryCalls).toBe(1);
    expect(res1.status).toBe('expire');

    // 2. Uji order baru melewati expiry lokal yang ternyata sudah dibayar (meski paidTime invalid string)
    await svc.createQrisCharge({ orderId: 'ORD-LATE-PAY', grossAmount: 35000 });
    const cached2 = DokuService.getCachedOrder('ORD-LATE-PAY')!;
    cached2.expiryTimeMs = Date.now() - 1000;
    queryBehavior = 'settled_bad_date';
    const res2 = await svc.getOrderStatus('ORD-LATE-PAY');
    expect(res2.status).toBe('settlement');
    expect(res2.settlementTime).toBeTruthy();
  });

  it('C-T3: PartnerService.updateKioskPaper menginvalidasi heartbeatKioskCache sehingga heartbeat berikutnya membaca DB segar', async () => {
    let dbPaper = 80;
    let dbDisabled: string[] = [];
    const prismaMock: any = {
      kiosk: {
        findUnique: vi.fn(async () => ({
          id: 'k-refill',
          code: 'MJA-09',
          name: 'Booth 9',
          location: 'Mall',
          apiKey: 'api-key-refill-9',
          status: 'ONLINE',
          hardwareId: 'HW-9',
          isLocked: false,
          lockReason: null,
          paperRemaining: dbPaper,
          paperRollCapacity: 400,
          disabledPackageIds: dbDisabled,
          printerStatus: 'READY',
          cameraStatus: 'READY',
          appVersion: '2.0.0',
          ipAddress: '127.0.0.1',
          lastHeartbeat: new Date(),
          partnerId: 'p-1',
        })),
        findFirst: vi.fn(async () => ({
          id: 'k-refill',
          code: 'MJA-09',
          name: 'Booth 9',
          apiKey: 'api-key-refill-9',
          paperRemaining: dbPaper,
          paperRollCapacity: 400,
          disabledPackageIds: dbDisabled,
          partnerId: 'p-1',
        })),
        update: vi.fn(async ({ data }: any) => {
          if (data.paperRemaining !== undefined) dbPaper = data.paperRemaining;
          if (data.disabledPackageIds !== undefined) dbDisabled = data.disabledPackageIds;
          return {
            id: 'k-refill',
            code: 'MJA-09',
            name: 'Booth 9',
            paperRemaining: dbPaper,
            paperRollCapacity: 400,
            disabledPackageIds: dbDisabled,
          };
        }),
      },
    };

    const kioskSvc = new KioskService(prismaMock);
    const partnerSvc = new PartnerService(prismaMock);

    // 1. Prime heartbeat cache dengan sisa kertas lama (80)
    await kioskSvc.processHeartbeat('api-key-refill-9', { status: 'ONLINE', paperRemaining: 80, hardwareId: 'HW-9' });
    expect(prismaMock.kiosk.findUnique).toHaveBeenCalledTimes(1);

    // 2. Partner refill kertas jadi 400 -> wajib invalidasi cache heartbeat
    await partnerSvc.updateKioskPaper('p-1', 'k-refill', { paperRemaining: 400 });

    // 3. Heartbeat berikutnya wajib baca DB lagi (findUnique dipanggil ke-2 kali) & menerima nilai 400
    const hb2 = await kioskSvc.processHeartbeat('api-key-refill-9', { status: 'ONLINE', paperRemaining: 80, hardwareId: 'HW-9' });
    expect(prismaMock.kiosk.findUnique).toHaveBeenCalledTimes(2);
    expect(hb2.paperRemaining).toBe(400);
  });

  it('D-T2: PartnerService.remoteBypassKiosk menolak sesi sudah settlement, bebas double-dispense, & mencatat AuditLog', async () => {
    const auditLogs: any[] = [];
    const kioskObj = {
      id: 'k-bypass-1',
      code: 'MJA-BP1',
      name: 'Booth BP',
      partnerId: 'p-1',
      partner: { id: 'p-1', name: 'Mitra BP' },
    };

    // 1. Sesi aktif yang sudah punya payment settlement -> ditolak 409!
    const prismaSettled: any = {
      kiosk: { findFirst: async () => kioskObj },
      session: {
        findFirst: async () => ({
          id: 'ses-paid-1',
          state: 'AWAITING_PAYMENT',
          payments: [{ id: 'pay-1', transactionStatus: 'settlement', grossAmount: 35000 }],
        }),
      },
      payment: { updateMany: vi.fn() },
      auditLog: { create: vi.fn(async ({ data }: any) => auditLogs.push(data)) },
    };
    const svcSettled = new PartnerService(prismaSettled);
    await expect(svcSettled.remoteBypassKiosk('p-1', 'k-bypass-1')).rejects.toMatchObject({ statusCode: 409 });
    expect(prismaSettled.payment.updateMany).not.toHaveBeenCalled();

    // 2. Tidak ada sesi aktif -> HANYA menerbitkan 1 PASS code (TIDAK mengirim remote command BYPASS_PAYMENT sekaligus!)
    popRemoteCommands('k-bypass-1'); // bersihkan antrean
    const prismaNoSess: any = {
      kiosk: { findFirst: async () => kioskObj },
      session: { findFirst: async () => null },
      accessCode: {
        findUnique: async () => null,
        create: async ({ data }: any) => ({ id: 'ac-bp', ...data, createdAt: new Date(), package: null }),
      },
      auditLog: { create: vi.fn(async ({ data }: any) => auditLogs.push(data)) },
    };
    const svcNoSess = new PartnerService(prismaNoSess);
    const bypassRes = await svcNoSess.remoteBypassKiosk('p-1', 'k-bypass-1');
    expect(bypassRes.mode).toBe('PASS_CODE_GENERATED');
    expect(popRemoteCommands('k-bypass-1')).toHaveLength(0);
    expect(auditLogs.some((l) => l.action === 'PARTNER_REMOTE_BYPASS')).toBe(true);
  });

  it('D-T4: PartnerService melarang extend PASS REVOKED & menegakkan atomic updateMany/deleteMany (409 saat race)', async () => {
    let passRow: any = {
      id: 'pass-1',
      code: 'PASS-RACE',
      status: 'REVOKED',
      amount: 35000,
      expiresAt: new Date(Date.now() + 3600_000),
      usedAt: null,
      usedSessionId: null,
    };

    const prismaMock: any = {
      accessCode: {
        findFirst: async () => passRow,
        updateMany: vi.fn(async () => ({ count: 0 })), // simulasi baru terpakai di milidetik sama
        deleteMany: vi.fn(async () => ({ count: 0 })),
      },
      auditLog: { create: vi.fn() },
    };

    const svc = new PartnerService(prismaMock);

    // 1. PASS REVOKED dilarang di-extend (400)
    await expect(svc.extendPartnerPass('p-1', 'pass-1', 24)).rejects.toMatchObject({ statusCode: 400 });

    // 2. PASS ACTIVE tetapi updateMany mengembalikan count=0 (TOCTOU race) -> 409 CONFLICT
    passRow = { ...passRow, status: 'ACTIVE' };
    await expect(svc.extendPartnerPass('p-1', 'pass-1', 24)).rejects.toMatchObject({ statusCode: 409 });
    await expect(svc.revokePartnerPass('p-1', 'pass-1', 'Salah')).rejects.toMatchObject({ statusCode: 409 });
    await expect(svc.deletePartnerPass('p-1', 'pass-1')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('D-T5: VoucherService & schema memparsing YYYY-MM-DD sebagai batas WIB (00:00 & 23:59:59.999+07:00) & menolak validUntil < validFrom', async () => {
    let savedVoucher: any = null;
    const svc = new VoucherService({
      voucher: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          savedVoucher = data;
          return {
            id: 'v-wib-1',
            ...data,
            usedCount: 0,
            createdAt: new Date(),
            kiosk: null,
          };
        },
      },
    } as any);

    await svc.createVoucher({
      code: 'NEWYEAR',
      discountType: 'percentage',
      discountValue: 15,
      minSpend: 0,
      validFrom: '2026-12-01',
      validUntil: '2026-12-31',
      usageLimit: 100,
      isActive: true,
    });

    // 2026-12-01 00:00:00.000+07:00 = 2026-11-30T17:00:00.000Z
    expect(savedVoucher.validFrom.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    // 2026-12-31 23:59:59.999+07:00 = 2026-12-31T16:59:59.999Z (bukan 00:00Z / 07:00 WIB!)
    expect(savedVoucher.validUntil.toISOString()).toBe('2026-12-31T16:59:59.999Z');

    // Schema & service menolak validUntil < validFrom
    const parsedBad = createVoucherSchema.safeParse({
      code: 'BADDATE',
      discountType: 'fixed',
      discountValue: 5000,
      validFrom: '2026-12-31',
      validUntil: '2026-12-01',
    });
    expect(parsedBad.success).toBe(false);

    await expect(
      svc.createVoucher({
        code: 'BADDATE2',
        discountType: 'fixed',
        discountValue: 5000,
        minSpend: 0,
        validFrom: '2026-12-31',
        validUntil: '2026-12-01',
        usageLimit: 10,
        isActive: true,
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('E-K2: Operator generateCashPass mewajibkan alasan untuk Rp 0/diskon & redeemAccessCode menyinkronkan penuh kuota paket', async () => {
    const auditLogs: any[] = [];
    const opSvc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          name: 'Kasir 1',
          partnerId: 'p-1',
          kioskId: 'k-1',
          kiosk: { id: 'k-1', partnerId: 'p-1' },
        }),
      },
      package: {
        findUnique: async () => ({
          id: 'pkg-vip',
          name: 'Paket VIP',
          price: 50000,
          isActive: true,
          partnerId: 'p-1',
        }),
      },
      accessCode: {
        findUnique: async () => null,
        create: async ({ data }: any) => ({ id: 'ac-1', ...data, createdAt: new Date(), package: null }),
      },
      auditLog: {
        create: async ({ data }: any) => {
          auditLogs.push(data);
          return data;
        },
      },
    } as any);

    // 1. Rp 0 tanpa catatan -> ditolak 400
    await expect(
      opSvc.generateCashPass('op-1', { type: 'SESSION', amount: 0 })
    ).rejects.toMatchObject({ statusCode: 400 });

    // 2. Nominal di bawah harga paket tanpa alasan -> ditolak 400
    await expect(
      opSvc.generateCashPass('op-1', { type: 'SESSION', packageId: 'pkg-vip', amount: 10000 })
    ).rejects.toMatchObject({ statusCode: 400 });

    // 3. Rp 0 dengan alasan komplimen sah -> berhasil & tercatat di AuditLog
    await opSvc.generateCashPass('op-1', { type: 'SESSION', amount: 0, customerNote: 'Komplimen Event VIP' });
    expect(auditLogs.some((a) => a.action === 'OPERATOR_COMPLIMENT_PASS')).toBe(true);

    // 4. redeemAccessCode dengan paket berbeda menyinkronkan maxShots/maxSelections/totalPrints/durationSeconds/packageName
    let updatedSessionData: any = null;
    const txMock: any = {
      accessCode: {
        findUnique: async () => ({
          id: 'ac-vip',
          code: 'PASS-VIP1',
          type: 'SESSION',
          status: 'ACTIVE',
          amount: 50000,
          packageId: 'pkg-vip',
          kioskId: 'k-1',
          partnerId: 'p-1',
          expiresAt: new Date(Date.now() + 3600_000),
          package: {
            id: 'pkg-vip',
            name: 'Paket VIP',
            price: 50000,
            maxShots: 12,
            maxSelections: 6,
            defaultPrints: 4,
            durationSeconds: 300,
          },
          kiosk: { id: 'k-1', code: 'MJA-01', name: 'Booth 1' },
          partner: { id: 'p-1', name: 'Mitra 1' },
        }),
        updateMany: async () => ({ count: 1 }),
      },
      session: {
        findUnique: async () => ({
          id: 'ses-basic',
          state: 'AWAITING_PAYMENT',
          packageId: 'pkg-basic',
          basePrice: 30000,
          totalPrice: 30000,
          kioskId: 'k-1',
        }),
        update: async ({ data }: any) => {
          updatedSessionData = data;
          return { id: 'ses-basic', ...data };
        },
      },
      payment: { create: async ({ data }: any) => data },
      auditLog: { create: async ({ data }: any) => data },
    };
    const acSvc = new AccessCodeService({ $transaction: async (fn: any) => fn(txMock) } as any);
    await acSvc.redeemAccessCode('ses-basic', 'PASS-VIP1', { id: 'k-1', partnerId: 'p-1' });

    expect(updatedSessionData.packageId).toBe('pkg-vip');
    expect(updatedSessionData.packageName).toBe('Paket VIP');
    expect(updatedSessionData.maxShots).toBe(12);
    expect(updatedSessionData.maxSelections).toBe(6);
    expect(updatedSessionData.totalPrints).toBe(4);
    expect(updatedSessionData.durationSeconds).toBe(300);
    expect(updatedSessionData.basePrice).toBe(50000);
  });

  it('E-T3 & E-T8: getOperatorShiftSummary mengembalikan rincian akurat >50 tiket & getRecentSessions mengurutkan photos by shotNumber', async () => {
    const future = new Date(Date.now() + 3600_000);
    const sixtyFivePasses = [
      ...Array.from({ length: 55 }, () => ({
        amount: 35000,
        status: 'USED',
        type: 'SESSION',
        extraPrints: 0,
        expiresAt: future,
      })),
      ...Array.from({ length: 10 }, () => ({
        amount: 15000,
        status: 'USED',
        type: 'EXTRA_PRINT',
        extraPrints: 1,
        expiresAt: future,
      })),
    ];

    let capturedPhotosInclude: any = null;
    const opSvc = new OperatorService({
      accessCode: { findMany: async () => sixtyFivePasses },
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          partnerId: 'p-1',
          kioskId: 'k-1',
          kiosk: { id: 'k-1', partnerId: 'p-1' },
        }),
      },
      session: {
        findMany: vi.fn(async ({ include }: any) => {
          capturedPhotosInclude = include?.photos;
          return [];
        }),
      },
    } as any);

    const summary = await opSvc.getOperatorShiftSummary('op-1');
    expect(summary.totalPasses).toBe(65);
    expect(summary.sessionCashAmount).toBe(55 * 35000);
    expect(summary.extraPrintCashAmount).toBe(10 * 15000);
    expect(summary.sessionCashAmount + summary.extraPrintCashAmount).toBe(summary.totalCashAmount);

    await opSvc.getRecentSessions('op-1', 10);
    expect(capturedPhotosInclude?.orderBy).toEqual({ shotNumber: 'asc' });
  });

  it('E-T5: redeemExtraPrintAccessCode memakai atomic { increment } + usedSessionId=null & completeSession tidak membuang extra-print offline ke-2', async () => {
    let capturedExtraClaimData: any = null;
    let capturedSessionUpdateData: any = null;
    const txMock: any = {
      accessCode: {
        findUnique: async () => ({
          id: 'ac-ext-atomic',
          code: 'EXT-ATOMIC',
          type: 'EXTRA_PRINT',
          status: 'ACTIVE',
          amount: 15000,
          extraPrints: 2,
          kioskId: 'k-1',
          partnerId: 'p-1',
          packageId: null,
          expiresAt: new Date(Date.now() + 3600_000),
          kiosk: { id: 'k-1', code: 'MJA-01', name: 'Booth 1' },
          partner: { id: 'p-1', name: 'Mitra 1' },
        }),
        updateMany: async ({ data }: any) => {
          capturedExtraClaimData = data;
          return { count: 1 };
        },
      },
      session: {
        findUnique: async () => ({
          id: 'ses-qris-1',
          kioskId: 'k-1',
          additionalPrints: 1,
          additionalPrintCost: 15000,
          totalPrice: 50000,
        }),
        update: async ({ data }: any) => {
          capturedSessionUpdateData = data;
          return { id: 'ses-qris-1', additionalPrints: 3, additionalPrintCost: 30000, totalPrice: 65000 };
        },
      },
      payment: { create: async ({ data }: any) => data },
      auditLog: { create: async ({ data }: any) => data },
    };

    const acSvc = new AccessCodeService({ $transaction: async (fn: any) => fn(txMock) } as any);
    await acSvc.redeemExtraPrintAccessCode('ses-qris-1', 'EXT-ATOMIC', 2, { id: 'k-1', partnerId: 'p-1' });

    expect(capturedExtraClaimData.usedSessionId).toBeNull();
    expect(capturedSessionUpdateData.additionalPrints).toEqual({ increment: 2 });
    expect(capturedSessionUpdateData.additionalPrintCost).toEqual({ increment: 15000 });
    expect(capturedSessionUpdateData.totalPrice).toEqual({ increment: 15000 });

    // completeSession: 1 CASH-EXT- di Cloud hanya men-dedupe 1 ORDER-EXTPASS- yang cocok,
    // sementara extra-print offline ke-2 tetap tersimpan!
    const upsertedOrderIds: string[] = [];
    const sessSvc = new SessionService({
      session: {
        findUnique: async () => ({
          id: 'ses-multi-ext',
          kioskId: 'k-1',
          basePrice: 35000,
          totalPrice: 50000,
          additionalPrints: 1,
          additionalPrintCost: 15000,
          payments: [
            { orderId: 'CASH-EXT-CLOUD-1', grossAmount: 15000, paymentType: 'cash_access_code', transactionStatus: 'settlement' },
          ],
        }),
        update: async ({ data }: any) => ({
          id: 'ses-multi-ext',
          packageId: 'pkg-1',
          package: { name: 'Paket 1' },
          state: data.state,
          basePrice: 35000,
          additionalPrints: data.additionalPrints ?? 2,
          additionalPrintCost: data.additionalPrintCost ?? 30000,
          totalPrice: data.totalPrice ?? 65000,
          maxShots: 6,
          maxSelections: 3,
          totalPrints: 3,
          durationSeconds: 180,
          shotsTaken: 4,
          photosSelected: 2,
          photosPrinted: 3,
          createdAt: new Date(),
          expiresAt: new Date(),
          payments: [],
        }),
      },
      payment: {
        findUnique: async () => null,
        upsert: async ({ create }: any) => {
          upsertedOrderIds.push(create.orderId);
          return create;
        },
      },
      package: { findUnique: async () => null },
      kiosk: { findUnique: async () => null },
    } as any);

    await sessSvc.completeSession(
      'ses-multi-ext',
      {
        packageId: 'pkg-1',
        shotsTaken: 4,
        photosSelected: 2,
        photosPrinted: 3,
        settledPayments: [
          { orderId: 'ORDER-EXTPASS-DUP-1', grossAmount: 15000, paymentMethod: 'ACCESS_CODE', printCopies: 1 },
          { orderId: 'ORDER-EXTPASS-OFFLINE-2', grossAmount: 15000, paymentMethod: 'ACCESS_CODE', printCopies: 1 },
        ],
      },
      'k-1'
    );

    expect(upsertedOrderIds).toEqual(['ORDER-EXTPASS-OFFLINE-2']);
  });
});
