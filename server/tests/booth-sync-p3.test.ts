// tests/booth-sync-p3.test.ts
// Verifikasi Tahap 3: Kontrak Sinkronisasi Booth, Package Lookup, paymentType Case & Zero Phantom Session

import { describe, it, expect, afterEach } from 'vitest';
import Fastify from 'fastify';
import { SessionService } from '../src/services/session.service.js';
import { AccessCodeService } from '../src/services/accessCode.service.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { KioskService } from '../src/services/kiosk.service.js';
import { OwnerService } from '../src/services/owner.service.js';
import { PartnerService } from '../src/services/partner.service.js';
import { voucherRoutes } from '../src/routes/voucher.routes.js';
import { sessionRoutes } from '../src/routes/session.routes.js';
import { ownerRoutes } from '../src/routes/owner.routes.js';
import { partnerRoutes } from '../src/routes/partner.routes.js';
import { operatorRoutes } from '../src/routes/operator.routes.js';
import { withNewPaperEpoch, extractPaperEpoch } from '../src/utils/kioskConfig.util.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import { reloadEnv } from '../src/config/env.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['BOOTH_API_KEY'] = 'server-env-key-must-be-ignored';
process.env['NODE_ENV'] = 'test';
process.env['LOG_LEVEL'] = 'silent';
reloadEnv();

describe('Tahap 3: Booth Sync Contract, Package Removal & Transaction Integrity', () => {
  afterEach(() => {
    reloadEnv();
  });

  it('Semua endpoint paket Cloud yang dihapus (/api/public/packages, /api/packages, owner/partner/operator packages) mengembalikan 404', async () => {
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {} as any);
    await app.register(ownerRoutes);
    await app.register(partnerRoutes);
    await app.register(operatorRoutes);

    const calls: Array<{ method: 'GET' | 'PATCH'; url: string }> = [
      { method: 'GET', url: '/api/public/packages' },
      { method: 'GET', url: '/api/packages' },
      { method: 'GET', url: '/api/partner/packages' },
      { method: 'GET', url: '/api/operator/packages' },
      { method: 'PATCH', url: '/api/owner/kiosks/k1/packages' },
      { method: 'PATCH', url: '/api/partner/kiosks/k1/packages' },
    ];

    for (const c of calls) {
      const res = await app.inject({ method: c.method, url: c.url });
      expect(res.statusCode).toBe(404);
    }

    await app.close();
  });

  it('SessionService.completeSession menormalkan paymentType TEST_BYPASS/ACCESS_CODE & menghapus /cancel', async () => {
    const upsertedPayments: any[] = [];
    const prismaMock = {
      package: {
        findUnique: async ({ where }: any) => (where.id === 'pkg-1' ? { id: 'pkg-1', price: 35000, isActive: true, maxShots: 6, maxSelections: 3, defaultPrints: 1, durationSeconds: 180, additionalPrintPrice: 10000 } : null),
      },
      session: {
        findUnique: async ({ where }: any) =>
          where.id === 'ses-prewarm'
            ? { id: 'ses-prewarm', packageId: 'pkg-0', basePrice: 0, totalPrice: 0, kioskId: 'k1', additionalPrints: 0, additionalPrintCost: 0, maxShots: 6, maxSelections: 3, totalPrints: 1, durationSeconds: 180, shotsTaken: 0, photosSelected: 0, photosPrinted: 0, createdAt: new Date(), expiresAt: new Date() }
            : null,
        update: async ({ data }: any) => ({
          id: 'ses-prewarm',
          packageId: data.packageId || 'pkg-1',
          package: { name: 'Paket 1' },
          state: data.state,
          basePrice: data.basePrice ?? 35000,
          additionalPrints: 0,
          additionalPrintCost: 0,
          totalPrice: data.totalPrice ?? 35000,
          maxShots: 6,
          maxSelections: 3,
          totalPrints: 1,
          durationSeconds: 180,
          shotsTaken: data.shotsTaken,
          photosSelected: data.photosSelected,
          photosPrinted: data.photosPrinted,
          createdAt: new Date(),
          expiresAt: new Date(),
          payments: [],
        }),
      },
      payment: {
        findUnique: async () => null,
        upsert: async ({ create }: any) => {
          upsertedPayments.push(create);
          return create;
        },
      },
      kiosk: {
        findUnique: async () => null,
      },
    } as any;

    const svc = new SessionService(prismaMock);
    await svc.completeSession(
      'ses-prewarm',
      {
        packageId: 'pkg-1',
        shotsTaken: 4,
        photosSelected: 2,
        photosPrinted: 1,
        settledPayments: [
          { orderId: 'BYP-1', grossAmount: 0, paymentMethod: 'TEST_BYPASS' },
          { orderId: 'COD-1', grossAmount: 35000, paymentMethod: 'ACCESS_CODE' },
        ],
      },
      'k1'
    );

    expect(upsertedPayments.map((p) => p.paymentType)).toEqual(['TEST_BYPASS', 'cash_access_code']);

    // Route /api/sessions/:id/cancel harus mengembalikan 404
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      kiosk: {
        findUnique: async () => ({ id: 'k1', code: 'MJA-01', name: 'Booth', partnerId: null, isLocked: false }),
        findFirst: async () => ({ id: 'k1', code: 'MJA-01', name: 'Booth', partnerId: null, isLocked: false }),
      },
    } as any);
    await app.register(sessionRoutes);

    const cancelRes = await app.inject({
      method: 'POST',
      url: '/api/sessions/ses-1/cancel',
      headers: { 'x-booth-key': 'test-booth-key' },
      payload: { reason: 'test' },
    });
    expect(cancelRes.statusCode).toBe(404);
    await app.close();
  });

  it('SessionService.createSession mengabaikan global maintenanceMode & tidak jatuh ke kiosk acak', async () => {
    let createdSessionData: any = null;
    const prismaMock = {
      package: {
        findUnique: async () => ({ id: 'pkg-1', name: 'Paket', price: 30000, additionalPrintPrice: 5000, maxShots: 6, maxSelections: 3, defaultPrints: 1, durationSeconds: 180, isActive: true }),
      },
      session: {
        findUnique: async () => null,
        findMany: async () => [],
        create: async ({ data }: any) => {
          createdSessionData = data;
          return { ...data, createdAt: new Date(), package: { name: 'Paket' }, payments: [] };
        },
      },
    } as any;

    const svc = new SessionService(prismaMock);
    const created = await svc.createSession({ packageId: 'pkg-1', additionalPrints: 0 });
    expect(createdSessionData.kioskId).toBeNull();
    expect(created.id).toMatch(/^MJA-\d{8}-\d{4}$/);
  });

  it('DeliveryService.getOrCreateGallery membuat sesi placeholder Rp 0 (bukan phantom Rp 50.000)', async () => {
    let createdPlaceholder: any = null;
    const prismaMock = {
      gallery: {
        findUnique: async () => null,
        create: async ({ data }: any) => ({
          id: 'gal-1',
          sessionId: data.sessionId,
          token: data.token,
          expiresAt: data.expiresAt,
          accessCount: 0,
        }),
      },
      settings: { findFirst: async () => ({ boothName: 'Minja' }) },
      session: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          createdPlaceholder = data;
          return data;
        },
      },
      package: {
        findFirst: async () => ({ id: 'pkg-existing', maxShots: 6, maxSelections: 3, defaultPrints: 2, durationSeconds: 180 }),
      },
    } as any;

    const svc = new DeliveryService(prismaMock);
    await svc.getOrCreateGallery('MJA-20261118-0099', { callerKioskId: 'k-booth-1' });

    expect(createdPlaceholder.basePrice).toBe(0);
    expect(createdPlaceholder.totalPrice).toBe(0);
    expect(createdPlaceholder.kioskId).toBe('k-booth-1');
  });

  it('KioskService remote print queue bekerja murni in-memory tanpa file JSON disk', () => {
    KioskService.popPrintCommands('k-mem-1');
    KioskService.queuePrintCommand('k-mem-1', {
      id: 'cmd-1',
      sessionId: 'MJA-20261118-0001',
      copies: 2,
      reason: 'Reprint Test',
      requestedBy: 'Kasir A',
      createdAt: new Date().toISOString(),
    });
    const popped = KioskService.popPrintCommands('k-mem-1');
    expect(popped).toHaveLength(1);
    expect(popped[0].copies).toBe(2);
    expect(KioskService.popPrintCommands('k-mem-1')).toHaveLength(0);
  });

  it('Tahap 1: SessionService.completeSession mencegah double-counting ORDER-PASS-/ORDER-EXTPASS- & menjaga totalPrice QRIS+Extra', async () => {
    const upsertedPayments: any[] = [];
    let updatedSessionData: any = null;
    const prismaMock = {
      session: {
        findUnique: async () => ({
          id: 'ses-qris-ext',
          packageId: 'pkg-1',
          basePrice: 30000,
          additionalPrints: 1,
          additionalPrintCost: 0,
          totalPrice: 45000,
          kioskId: 'k1',
          payments: [
            { orderId: 'CASH-CODE-111', grossAmount: 30000, paymentType: 'cash_access_code', transactionStatus: 'settlement' },
            { orderId: 'CASH-EXT-222', grossAmount: 15000, paymentType: 'cash_access_code', transactionStatus: 'settlement' },
          ],
        }),
        update: async ({ data }: any) => {
          updatedSessionData = data;
          return {
            id: 'ses-qris-ext',
            packageId: 'pkg-1',
            package: { name: 'Paket 1' },
            state: data.state,
            basePrice: 30000,
            additionalPrints: data.additionalPrints ?? 1,
            additionalPrintCost: data.additionalPrintCost ?? 15000,
            totalPrice: data.totalPrice ?? 45000,
            maxShots: 6,
            maxSelections: 3,
            totalPrints: 2,
            durationSeconds: 180,
            shotsTaken: data.shotsTaken,
            photosSelected: data.photosSelected,
            photosPrinted: data.photosPrinted,
            createdAt: new Date(),
            expiresAt: new Date(),
            payments: [],
          };
        },
      },
      payment: {
        findUnique: async () => null,
        upsert: async ({ create }: any) => {
          upsertedPayments.push(create);
          return create;
        },
      },
      kiosk: { findUnique: async () => null },
    } as any;

    const svc = new SessionService(prismaMock);
    await svc.completeSession(
      'ses-qris-ext',
      {
        packageId: 'pkg-1',
        shotsTaken: 4,
        photosSelected: 2,
        photosPrinted: 2,
        settledPayments: [
          { orderId: 'ORDER-PASS-PASS1234-9999', grossAmount: 30000, paymentMethod: 'ACCESS_CODE' },
          { orderId: 'ORDER-EXTPASS-EXT5678-8888', grossAmount: 15000, paymentMethod: 'ACCESS_CODE', printCopies: 1 },
        ],
      },
      'k1'
    );

    expect(upsertedPayments).toHaveLength(0);
    expect(updatedSessionData.state).toBe('COMPLETED');
  });

  it('Tahap 1: AccessCodeService.redeemExtraPrintAccessCode otomatis membuat sesi Cloud jika Lazy Sync belum berjalan', async () => {
    let createdSession: any = null;
    let updatedSession: any = null;
    let createdPayment: any = null;
    const prismaMock = {
      $transaction: async (fn: any) => fn(prismaMock),
      accessCode: {
        findUnique: async () => ({
          id: 'ac-ext-1',
          code: 'EXT-9999',
          type: 'EXTRA_PRINT',
          status: 'ACTIVE',
          amount: 15000,
          extraPrints: 1,
          kioskId: 'k1',
          partnerId: 'p1',
          packageId: null,
          expiresAt: new Date(Date.now() + 3600_000),
          kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
          partner: { id: 'p1', name: 'Mitra 1' },
        }),
        findFirst: async () => null,
        update: async () => ({}),
        updateMany: async () => ({ count: 1 }),
      },
      session: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          createdSession = {
            ...data,
            package: { id: 'pkg-1', name: 'Standar', price: 30000 },
          };
          return createdSession;
        },
        update: async ({ data }: any) => {
          const resolveNum = (cur: number, val: any) =>
            val && typeof val === 'object' && 'increment' in val ? (cur || 0) + Number(val.increment) : val;
          updatedSession = {
            ...createdSession,
            ...data,
            additionalPrints:
              data.additionalPrints !== undefined
                ? resolveNum(createdSession.additionalPrints || 0, data.additionalPrints)
                : createdSession.additionalPrints,
            additionalPrintCost:
              data.additionalPrintCost !== undefined
                ? resolveNum(createdSession.additionalPrintCost || 0, data.additionalPrintCost)
                : createdSession.additionalPrintCost,
            totalPrice:
              data.totalPrice !== undefined
                ? resolveNum(createdSession.totalPrice || 0, data.totalPrice)
                : createdSession.totalPrice,
          };
          return updatedSession;
        },
      },
      package: {
        findUnique: async () => ({
          id: 'pkg-1',
          name: 'Standar',
          price: 30000,
          maxShots: 6,
          maxSelections: 3,
          defaultPrints: 1,
          durationSeconds: 180,
          isActive: true,
        }),
      },
      payment: {
        create: async ({ data }: any) => {
          createdPayment = data;
          return data;
        },
      },
      auditLog: {
        create: async () => ({}),
      },
    } as any;

    const svc = new AccessCodeService(prismaMock);
    const res = await svc.redeemExtraPrintAccessCode(
      'MJA-LAZY-001',
      'EXT-9999',
      1,
      { id: 'k1', code: 'MJA-01', partnerId: 'p1' },
      'pkg-1'
    );

    expect(res.success).toBe(true);
    expect(res.extraPrints).toBe(1);
    expect(res.paymentOrderId).toMatch(/^CASH-EXT-/);
    expect(createdSession.id).toBe('MJA-LAZY-001');
    expect(updatedSession.additionalPrints).toBe(1);
    expect(updatedSession.totalPrice).toBe(45000);
    expect(createdPayment.grossAmount).toBe(15000);
  });

  it('Tahap 2: KioskService.processHeartbeat melindungi refill Cloud berbasis paperEpoch dari timpaan heartbeat lama', async () => {
    let dbPaper = 400;
    const epochFlag = '__CFG:PAPER_EPOCH:1763470000_ab__';
    let lastUpdatedData: any = null;

    const prismaMock = {
      kiosk: {
        findUnique: async () => ({
          id: 'k-refill-1',
          code: 'MJA-01',
          name: 'Booth 1',
          location: 'Mall',
          status: 'ONLINE',
          hardwareId: 'WIN-1234',
          isLocked: false,
          lockReason: null,
          paperRemaining: dbPaper,
          paperRollCapacity: 400,
          disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__', epochFlag],
          printerStatus: 'READY',
          cameraStatus: 'READY',
          appVersion: '2.0.0',
          ipAddress: '127.0.0.1',
          lastHeartbeat: new Date(),
        }),
        update: async ({ data }: any) => {
          lastUpdatedData = data;
          if (typeof data.paperRemaining === 'number') {
            dbPaper = data.paperRemaining;
          }
          return {
            id: 'k-refill-1',
            code: 'MJA-01',
            name: 'Booth 1',
            location: 'Mall',
            status: 'ONLINE',
            hardwareId: 'WIN-1234',
            isLocked: false,
            lockReason: null,
            paperRemaining: dbPaper,
            paperRollCapacity: 400,
            disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__', epochFlag],
            printerStatus: 'READY',
            cameraStatus: 'READY',
            appVersion: '2.0.0',
            ipAddress: '127.0.0.1',
            lastHeartbeat: new Date(),
          };
        },
      },
    } as any;

    const svc = new KioskService(prismaMock);

    // 1. Heartbeat booth mengirim sisa lama (85) dengan paperEpoch lama ('') -> TIDAK boleh menimpa refill 400
    const res1 = await svc.processHeartbeat(
      'key-1',
      { status: 'ONLINE', paperRemaining: 85, paperEpoch: '', hardwareId: 'WIN-1234' },
      '127.0.0.1'
    );
    expect(dbPaper).toBe(400);
    expect(res1.paperRemaining).toBe(400);
    expect(res1.paperEpoch).toBe('1763470000_ab');
    expect(lastUpdatedData).toBeNull();

    // 2. Setelah booth sinkron & mencetak 3 lembar (397) dengan paperEpoch baru -> Cloud ikut turun ke 397
    const res2 = await svc.processHeartbeat(
      'key-1',
      { status: 'ONLINE', paperRemaining: 397, paperEpoch: '1763470000_ab', hardwareId: 'WIN-1234' },
      '127.0.0.1'
    );
    expect(dbPaper).toBe(397);
    expect(res2.paperRemaining).toBe(397);
  });

  it('Tahap 2: withNewPaperEpoch mempertahankan system flag __CFG:PAPER_TRACKING_ON__', () => {
    const nextFlags = withNewPaperEpoch(['__CFG:PAPER_TRACKING_ON__', '__CFG:PAPER_EPOCH:1234__'], '5678');
    expect(nextFlags).toEqual(['__CFG:PAPER_TRACKING_ON__', '__CFG:PAPER_EPOCH:5678__']);
    expect(extractPaperEpoch(nextFlags)).toBe('5678');
  });

  it('Tahap 3: POST /api/vouchers/validate menegakkan isolasi booth & partner berbasis X-Booth-Key', async () => {
    const kiosks = [
      { id: 'k-a1', code: 'MJA-A1', name: 'Booth A1', partnerId: 'partner-a', isLocked: false, apiKey: 'key-a1' },
      { id: 'k-a2', code: 'MJA-A2', name: 'Booth A2', partnerId: 'partner-a', isLocked: false, apiKey: 'key-a2' },
      { id: 'k-b1', code: 'MJA-B1', name: 'Booth B1', partnerId: 'partner-b', isLocked: false, apiKey: 'key-b1' },
    ];
    const vouchers = [
      {
        id: 'v-partner-a',
        code: 'MITRA_A',
        name: 'Promo Mitra A',
        discountType: 'fixed',
        discountValue: 10000,
        minSpend: 20000,
        maxDiscount: null,
        validFrom: new Date(Date.now() - 3600_000),
        validUntil: new Date(Date.now() + 3600_000),
        usageLimit: 50,
        usedCount: 0,
        isActive: true,
        partnerId: 'partner-a',
        kioskId: null,
      },
      {
        id: 'v-kiosk-a1',
        code: 'BOOTH_A1',
        name: 'Promo Khusus A1',
        discountType: 'fixed',
        discountValue: 5000,
        minSpend: 10000,
        maxDiscount: null,
        validFrom: new Date(Date.now() - 3600_000),
        validUntil: new Date(Date.now() + 3600_000),
        usageLimit: 50,
        usedCount: 0,
        isActive: true,
        partnerId: 'partner-a',
        kioskId: 'k-a1',
      },
    ];

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      kiosk: {
        findUnique: async ({ where }: any) => kiosks.find((k) => k.apiKey === where.apiKey) || null,
      },
      voucher: {
        findUnique: async ({ where }: any) => vouchers.find((v) => v.code === where.code) || null,
      },
    } as any);
    await app.register(voucherRoutes);

    // 1. Voucher MITRA_A di Booth B1 (partner berbeda) -> DITOLAK
    const crossPartnerRes = await app.inject({
      method: 'POST',
      url: '/api/vouchers/validate',
      headers: { 'x-booth-key': 'key-b1' },
      payload: { code: 'MITRA_A', subtotal: 30000 },
    });
    expect(crossPartnerRes.statusCode).toBe(200);
    expect(JSON.parse(crossPartnerRes.body).data.isValid).toBe(false);
    expect(JSON.parse(crossPartnerRes.body).data.errorCode).toBe('VOUCHER_PARTNER_INELIGIBLE');

    // 2. Voucher MITRA_A di Booth A2 (partner sama, kioskId null) -> LOLOS
    const samePartnerRes = await app.inject({
      method: 'POST',
      url: '/api/vouchers/validate',
      headers: { 'x-booth-key': 'key-a2' },
      payload: { code: 'MITRA_A', subtotal: 30000 },
    });
    expect(JSON.parse(samePartnerRes.body).data.isValid).toBe(true);
    expect(JSON.parse(samePartnerRes.body).data.discountAmount).toBe(10000);

    // 3. Voucher BOOTH_A1 di Booth A2 (partner sama, booth beda) -> DITOLAK
    const wrongBoothRes = await app.inject({
      method: 'POST',
      url: '/api/vouchers/validate',
      headers: { 'x-booth-key': 'key-a2' },
      payload: { code: 'BOOTH_A1', subtotal: 30000 },
    });
    expect(JSON.parse(wrongBoothRes.body).data.isValid).toBe(false);
    expect(JSON.parse(wrongBoothRes.body).data.errorCode).toBe('VOUCHER_BOOTH_INELIGIBLE');

    // 4. Header x-booth-key palsu -> 401
    const fakeKeyRes = await app.inject({
      method: 'POST',
      url: '/api/vouchers/validate',
      headers: { 'x-booth-key': 'fake-key' },
      payload: { code: 'MITRA_A', subtotal: 30000 },
    });
    expect(fakeKeyRes.statusCode).toBe(401);

    await app.close();
  });

  it('Tahap 5: Remote Reset & Remote Bypass masuk ke pendingRemoteCommands dan terkirim sekali lewat Heartbeat', async () => {
    const prismaMock = {
      kiosk: {
        findUnique: async ({ where }: any) => ({
          id: where?.id || 'k-cmd-1',
          code: 'MJA-01',
          name: 'Booth Cmd',
          location: 'Studio',
          status: 'ONLINE',
          hardwareId: 'WIN-CMD',
          isLocked: false,
          lockReason: null,
          paperRemaining: 200,
          paperRollCapacity: 400,
          disabledPackageIds: [],
          printerStatus: 'READY',
          cameraStatus: 'READY',
          appVersion: '2.0.0',
          ipAddress: '127.0.0.1',
          lastHeartbeat: new Date(),
        }),
        findFirst: async () => ({
          id: 'k-cmd-1',
          code: 'MJA-01',
          name: 'Booth Cmd',
          partnerId: 'p-cmd-1',
          partner: { id: 'p-cmd-1', name: 'Mitra Cmd' },
        }),
        update: async () => ({ id: 'k-cmd-1', code: 'MJA-01', status: 'ONLINE' }),
      },
      session: {
        findMany: async () => [],
        findFirst: async () => ({
          id: 'ses-cmd-pending',
          state: 'AWAITING_PAYMENT',
          kioskId: 'k-cmd-1',
          payments: [{ id: 'pay-pend-1', transactionStatus: 'pending', grossAmount: 25000 }],
        }),
        update: async ({ data }: any) => ({ id: 'ses-cmd-pending', ...data }),
        updateMany: async () => ({ count: 0 }),
      },
      payment: {
        updateMany: async () => ({ count: 1 }),
        create: async ({ data }: any) => data,
      },
      package: {
        findFirst: async () => ({ id: 'pkg-1', name: 'Standar', price: 25000, isActive: true }),
        findUnique: async () => ({ id: 'pkg-1', name: 'Standar', price: 25000, isActive: true }),
      },
      accessCode: {
        findUnique: async () => null,
        create: async ({ data }: any) => ({ id: 'ac-1', ...data }),
      },
      auditLog: {
        create: async () => ({}),
      },
    } as any;

    const ownerSvc = new OwnerService(prismaMock);
    const partnerSvc = new PartnerService(prismaMock);
    const kioskSvc = new KioskService(prismaMock);

    await ownerSvc.remoteResetKioskSession('k-cmd-1');
    const bypassRes = await partnerSvc.remoteBypassKiosk('p-cmd-1', 'k-cmd-1');
    expect(bypassRes.success).toBe(true);

    // Heartbeat 1 menerima 2 perintah antrean (RESET_SESSION + BYPASS_PAYMENT)
    const hb1 = await kioskSvc.processHeartbeat(
      'key-cmd-1',
      { status: 'ONLINE', paperRemaining: 200, hardwareId: 'WIN-CMD' },
      '127.0.0.1'
    );
    expect(hb1.pendingRemoteCommands.map((c) => c.type)).toEqual(['RESET_SESSION', 'BYPASS_PAYMENT']);

    // Heartbeat 2 kosong karena sudah di-pop
    const hb2 = await kioskSvc.processHeartbeat(
      'key-cmd-1',
      { status: 'ONLINE', paperRemaining: 200, hardwareId: 'WIN-CMD' },
      '127.0.0.1'
    );
    expect(hb2.pendingRemoteCommands).toHaveLength(0);
  });

  it('Tahap 4 (0-Paket Cloud): Session, Gallery, PASS, & PartnerService berjalan penuh dengan tabel packages kosong & simpan packageName lokal', async () => {
    let packageCreateCalled = false;
    let createdSessionRow: any = null;
    let lazyCompleteRow: any = null;
    let gallerySessionPlaceholder: any = null;
    let auditDetails: any = null;
    let extraLazySession: any = null;

    const sessionPrisma = {
      package: {
        findUnique: async () => null,
        findFirst: async () => null,
      },
      session: {
        findUnique: async ({ where }: any) => (where.id === 'MJA-LAZY-0PKG' ? null : null),
        findMany: async () => [],
        create: async ({ data }: any) => {
          createdSessionRow = data;
          lazyCompleteRow = data;
          return { ...data, package: null, payments: [], createdAt: new Date() };
        },
        update: async ({ data }: any) => ({
          ...createdSessionRow,
          ...data,
          package: null,
          payments: [],
          createdAt: new Date(),
          expiresAt: new Date(),
        }),
      },
      payment: {
        findUnique: async () => null,
        upsert: async ({ create }: any) => create,
      },
      kiosk: {
        findFirst: async () => null,
        findUnique: async () => null,
      },
    } as any;

    // 1. SessionService createSession & completeSession dengan 0 paket di Cloud + snapshot packageName lokal
    const sessionSvc = new SessionService(sessionPrisma);
    const createdDto = await sessionSvc.createSession(
      { id: 'MJA-20261124-0091', packageId: 'pkg_lokal_duo', packageName: 'Paket Duo Lokal', additionalPrints: 0 },
      'k-booth-lokal'
    );
    expect(createdDto.packageId).toBeNull();
    expect(createdDto.packageName).toBe('Paket Duo Lokal');

    const completedDto = await sessionSvc.completeSession(
      'MJA-LAZY-0PKG',
      {
        packageId: 'pkg_lokal_vip',
        packageName: 'Paket VIP Kiosk',
        shotsTaken: 6,
        photosSelected: 4,
        photosPrinted: 2,
        settledPayments: [{ orderId: 'CASH-LOCAL-1', grossAmount: 45000, paymentMethod: 'CASH' }],
      },
      'k-booth-lokal'
    );
    expect(lazyCompleteRow.packageId).toBeNull();
    expect(lazyCompleteRow.packageName).toBe('Paket VIP Kiosk');
    expect(completedDto.packageName).toBe('Paket VIP Kiosk');
    expect(completedDto.totalPrice).toBe(45000);

    // 2. DeliveryService.getOrCreateGallery tidak auto-create Paket Photobooth Standar
    const deliveryPrisma = {
      gallery: {
        findUnique: async () => null,
        create: async ({ data }: any) => ({ id: 'gal-0pkg', ...data, accessCount: 0 }),
      },
      settings: { findFirst: async () => ({ boothName: 'Minja Studio' }) },
      session: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          gallerySessionPlaceholder = data;
          return data;
        },
      },
      package: {
        findFirst: async () => null,
        create: async () => {
          packageCreateCalled = true;
          return {};
        },
      },
    } as any;

    const deliverySvc = new DeliveryService(deliveryPrisma);
    await deliverySvc.getOrCreateGallery('MJA-GAL-0PKG', { callerKioskId: 'k-booth-lokal' });
    expect(packageCreateCalled).toBe(false);
    expect(gallerySessionPlaceholder.packageId).toBeNull();
    expect(gallerySessionPlaceholder.packageName).toBe('Galeri Foto Sesi');

    // 3. AccessCodeService redeemAccessCode & redeemExtraPrintAccessCode tetap sukses saat package === null
    const acTx = {
      accessCode: {
        findUnique: async ({ where }: any) =>
          where.code === 'PASS-0PKG'
            ? {
                id: 'ac-0pkg',
                code: 'PASS-0PKG',
                type: 'SESSION',
                extraPrints: 0,
                amount: 35000,
                status: 'ACTIVE',
                kioskId: 'k1',
                partnerId: 'p1',
                packageId: null,
                package: null,
                expiresAt: new Date(Date.now() + 3600_000),
                kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
                partner: { id: 'p1', name: 'Mitra 1' },
              }
            : {
                id: 'ac-ext-0pkg',
                code: 'PASS-EXT0',
                type: 'EXTRA_PRINT',
                extraPrints: 2,
                amount: 20000,
                status: 'ACTIVE',
                kioskId: 'k1',
                partnerId: 'p1',
                packageId: null,
                package: null,
                expiresAt: new Date(Date.now() + 3600_000),
                kiosk: { id: 'k1', code: 'MJA-01', name: 'Booth 1' },
                partner: { id: 'p1', name: 'Mitra 1' },
              },
        findFirst: async () => null,
        update: async () => ({}),
        updateMany: async () => ({ count: 1 }),
      },
      session: {
        findUnique: async ({ where }: any) =>
          where.id === 'ses-redeem-0pkg'
            ? {
                id: 'ses-redeem-0pkg',
                state: 'AWAITING_PAYMENT',
                basePrice: 0,
                packageId: null,
                packageName: 'Paket VIP Lokal',
                additionalPrints: 0,
                totalPrice: 0,
                package: null,
              }
            : null,
        create: async ({ data }: any) => {
          extraLazySession = { ...data, package: null };
          return extraLazySession;
        },
        update: async ({ data, where }: any) => {
          const resolveInc = (base: number, val: any) =>
            val && typeof val === 'object' && 'increment' in val ? (base || 0) + Number(val.increment) : val;
          return {
            id: where.id,
            packageId: null,
            packageName: extraLazySession?.packageName || 'Paket VIP Lokal',
            package: null,
            ...data,
            additionalPrints:
              data.additionalPrints !== undefined
                ? resolveInc(extraLazySession?.additionalPrints || 0, data.additionalPrints)
                : 0,
            additionalPrintCost:
              data.additionalPrintCost !== undefined
                ? resolveInc(extraLazySession?.additionalPrintCost || 0, data.additionalPrintCost)
                : 0,
            totalPrice:
              data.totalPrice !== undefined
                ? resolveInc(extraLazySession?.totalPrice || 0, data.totalPrice)
                : 35000,
          };
        },
      },
      package: {
        findUnique: async () => null,
        findFirst: async () => null,
      },
      payment: { create: async ({ data }: any) => data },
      auditLog: {
        create: async ({ data }: any) => {
          auditDetails = data.details;
          return data;
        },
      },
    } as any;

    const acSvc = new AccessCodeService({ $transaction: async (fn: any) => fn(acTx) } as any);
    const redeemSessionRes = await acSvc.redeemAccessCode('ses-redeem-0pkg', 'PASS-0PKG', {
      id: 'k1',
      partnerId: 'p1',
    });
    expect(redeemSessionRes.success).toBe(true);
    expect(auditDetails.packageName).toBe('Paket VIP Lokal');

    const redeemExtraRes = await acSvc.redeemExtraPrintAccessCode(
      'ses-ext-lazy-0pkg',
      'PASS-EXT0',
      2,
      { id: 'k1', partnerId: 'p1' },
      'pkg_lokal_tidak_ada_di_cloud'
    );
    expect(redeemExtraRes.success).toBe(true);
    expect(extraLazySession.packageId).toBeNull();
    expect(redeemExtraRes.session.totalPrice).toBe(20000);
  });
});

