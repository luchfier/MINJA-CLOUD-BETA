// server/tests/financial-r2-phase3.test.ts
// Offline unit tests untuk verifikasi Fase 3:
// - R2 Opsi A (zero master secret broadcast, presigned PUT URLs, safe R2 cleanup)
// - DOKU SNAP BI webhook replay window, currency/amount guard, anti-downgrade, cross-tenant 403
// - Atomic Voucher & AccessCode (PASS) concurrency race protection
// - Rule 8 finalPhotoUrl Base64 guard & session paper double-decrement guard
// - WIB single-day/single-bound date ranges, Partner CSV >100 rows & WIB timezone, expired email guard
// 100% offline — tidak menyentuh Supabase, Cloudflare R2, atau DOKU live.

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { reloadEnv } from '../src/config/env.js';
import { KioskService, invalidateKioskHeartbeatCache } from '../src/services/kiosk.service.js';
import { StorageService } from '../src/services/storage.service.js';
import { DokuService, formatSnapWibTimestamp, signSnapSymmetric } from '../src/services/doku.service.js';
import { VoucherService } from '../src/services/voucher.service.js';
import { createVoucherSchema } from '../src/schemas/voucher.schema.js';
import { AccessCodeService } from '../src/services/accessCode.service.js';
import { completeSessionSchema } from '../src/schemas/session.schema.js';
import { SessionService } from '../src/services/session.service.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { SettingsService } from '../src/services/settings.service.js';
import { PartnerService, calculateWibDateRange } from '../src/services/partner.service.js';

const TEST_DOKU_SECRET = 'test_doku_secret_key_for_phase3_unit_tests_12345';

describe('Fase 3 — R2 Presigned URLs (Opsi A), DOKU Hardening & Integritas Keuangan', () => {
  beforeAll(() => {
    process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/minja_test';
    process.env.DIRECT_URL = 'postgresql://test:test@localhost:5432/minja_test';
    process.env.JWT_SECRET = 'unit_test_jwt_secret_minimum_32_characters_long_12345';
    process.env.S3_ENDPOINT = 'https://example-account.r2.cloudflarestorage.com';
    process.env.S3_ACCESS_KEY = 'r2_master_access_key_MUST_NOT_LEAK';
    process.env.S3_SECRET_KEY = 'r2_master_secret_key_MUST_NOT_LEAK';
    process.env.S3_BUCKET_NAME = 'minja-test-bucket';
    process.env.R2_PUBLIC_DOMAIN = 'https://tampung.minja.my.id';
    process.env.R2_USE_SIGNED_URLS = 'true';
    process.env.DOKU_CLIENT_ID = 'BRN-TEST-CLIENT';
    process.env.DOKU_SECRET_KEY = TEST_DOKU_SECRET;
    process.env.DOKU_MERCHANT_ID = 'M-TEST-01';
    process.env.DOKU_IS_PRODUCTION = 'false';
    reloadEnv();
  });

  beforeEach(() => {
    invalidateKioskHeartbeatCache();
    DokuService.clearCachesForTesting();
    SettingsService.clearCache();
  });

  it('Opsi A: Heartbeat tidak pernah membocorkan S3_ACCESS_KEY / S3_SECRET_KEY dan mengembalikan uploadMode=presigned', async () => {
    const prismaMock: any = {
      kiosk: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'kiosk-1',
          code: 'MJA-01',
          name: 'Booth 1',
          location: 'Mall A',
          status: 'ONLINE',
          hardwareId: 'WIN-ABC123',
          isLocked: false,
          lockReason: null,
          paperRemaining: 120,
          paperRollCapacity: 400,
          disabledPackageIds: [],
          printerStatus: 'READY',
          cameraStatus: 'READY',
          appVersion: '2.0.0',
          ipAddress: '127.0.0.1',
          lastHeartbeat: new Date(),
          partnerId: 'partner-1',
        }),
        update: vi.fn(),
      },
    };

    const service = new KioskService(prismaMock);
    const res = await service.processHeartbeat('mja_kiosk_live_abc', {
      status: 'ONLINE',
      paperRemaining: 120,
      hardwareId: 'WIN-ABC123',
    });

    expect(res.r2Config).toBeDefined();
    expect((res.r2Config as any).uploadMode).toBe('presigned');
    expect((res.r2Config as any).s3AccessKey).toBeUndefined();
    expect((res.r2Config as any).s3SecretKey).toBeUndefined();
    expect(JSON.stringify(res)).not.toContain('MUST_NOT_LEAK');
  });

  it('Opsi A: StorageService.createPresignedUploadUrls menolak path traversal/ekstensi terlarang dan menerbitkan Presigned PUT URL terkunci sesi', async () => {
    const storage = new StorageService();

    await expect(
      storage.createPresignedUploadUrls('../escape', [{ fileName: 'design_1.jpg' }])
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      storage.createPresignedUploadUrls('MJA01-20261228-0001', [{ fileName: '../other.jpg' }])
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      storage.createPresignedUploadUrls('MJA01-20261228-0001', [{ fileName: 'payload.svg' }])
    ).rejects.toMatchObject({ statusCode: 400 });

    const urls = await storage.createPresignedUploadUrls(
      'MJA01-20261228-0001',
      [{ fileName: 'design_1.jpg' }, { fileName: 'live_1.mp4' }],
      600
    );

    expect(urls).toHaveLength(2);
    expect(urls[0].objectKey).toBe('MJA01-20261228-0001/design_1.jpg');
    expect(urls[0].contentType).toBe('image/jpeg');
    expect(urls[0].putUrl).toContain('X-Amz-Signature=');
    expect(urls[0].putUrl).toContain('MJA01-20261228-0001/design_1.jpg');
    expect(urls[1].contentType).toBe('video/mp4');
  });

  it('R2 Cleanup Safety: Gagal hapus objek di R2 melempar error sehingga DB Gallery tidak dihapus (mencegah orphan permanen)', async () => {
    const storage = new StorageService();
    // Inject mock S3Client yang gagal saat DeleteObjectsCommand
    (storage as any).s3Client = {
      send: vi
        .fn()
        .mockResolvedValueOnce({
          Contents: [{ Key: 'SES-ORPHAN/design_1.jpg' }],
          IsTruncated: false,
        })
        .mockResolvedValueOnce({
          Errors: [{ Key: 'SES-ORPHAN/design_1.jpg', Code: 'InternalError', Message: 'R2 Down' }],
        }),
    };

    await expect(storage.deleteSessionObjects('SES-ORPHAN')).rejects.toThrow(/Gagal menghapus/);

    const galleryDeleteMock = vi.fn();
    const prismaMock: any = {
      gallery: {
        findMany: vi.fn().mockResolvedValue([{ id: 'gal-1', sessionId: 'SES-ORPHAN' }]),
        delete: galleryDeleteMock,
      },
      deliveryJob: {
        updateMany: vi.fn(),
      },
    };

    const delivery = new DeliveryService(prismaMock);
    (delivery as any).storageService = {
      isCloudStorageActive: () => true,
      deleteSessionObjects: vi.fn().mockRejectedValue(new Error('R2 Delete Failed')),
    };

    const cleanupRes = await delivery.cleanupExpiredGalleries(10);
    expect(cleanupRes.expiredCount).toBe(0);
    expect(galleryDeleteMock).not.toHaveBeenCalled();
  });

  it('DOKU Webhook: Menolak X-TIMESTAMP kadaluarsa (>5 menit), mata uang non-IDR, nominal null/mismatch, dan mencegah downgrade setelah settlement', async () => {
    const doku = new DokuService();
    const endpointPath = '/api/payments/doku/webhook';

    const makeSignedWebhook = (bodyObj: Record<string, any>, date: Date = new Date()) => {
      const rawBody = JSON.stringify(bodyObj);
      const ts = formatSnapWibTimestamp(date);
      const sig = signSnapSymmetric({
        method: 'POST',
        endpointPath,
        accessToken: '',
        body: rawBody,
        timestamp: ts,
        secretKey: TEST_DOKU_SECRET,
      });
      return {
        method: 'POST',
        endpointPath,
        rawBody,
        body: bodyObj,
        headers: {
          'x-signature': sig,
          'x-timestamp': ts,
        },
      };
    };

    // 1. Replay window (>5 menit lalu) -> 401
    const staleDate = new Date(Date.now() - 10 * 60 * 1000);
    const staleRes = await doku.handleWebhookNotification(
      makeSignedWebhook(
        {
          originalPartnerReferenceNo: 'ORD-STALE',
          latestTransactionStatus: '00',
          amount: { value: '35000.00', currency: 'IDR' },
        },
        staleDate
      )
    );
    expect(staleRes.httpStatus).toBe(401);

    // 2. Non-IDR currency -> 400
    const usdRes = await doku.handleWebhookNotification(
      makeSignedWebhook({
        originalPartnerReferenceNo: 'ORD-USD',
        latestTransactionStatus: '00',
        amount: { value: '35000.00', currency: 'USD' },
      })
    );
    expect(usdRes.httpStatus).toBe(400);

    // 3. Settlement tanpa amount -> 400
    const nullAmtRes = await doku.handleWebhookNotification(
      makeSignedWebhook({
        originalPartnerReferenceNo: 'ORD-NOAMT',
        latestTransactionStatus: '00',
      })
    );
    expect(nullAmtRes.httpStatus).toBe(400);

    // 4. Valid settlement -> 200 & status='settlement'
    const okRes = await doku.handleWebhookNotification(
      makeSignedWebhook({
        originalPartnerReferenceNo: 'ORD-SETTLED-1',
        latestTransactionStatus: '00',
        amount: { value: '35000.00', currency: 'IDR' },
      })
    );
    expect(okRes.httpStatus).toBe(200);
    expect(okRes.status).toBe('settlement');

    // 5. Out-of-order late EXPIRE ('05') webhook TIDAK boleh menurunkan status settlement!
    const lateExpireRes = await doku.handleWebhookNotification(
      makeSignedWebhook({
        originalPartnerReferenceNo: 'ORD-SETTLED-1',
        latestTransactionStatus: '05',
        amount: { value: '35000.00', currency: 'IDR' },
      })
    );
    expect(lateExpireRes.httpStatus).toBe(200);
    expect(lateExpireRes.status).toBe('settlement');
    expect(DokuService.getCachedOrder('ORD-SETTLED-1')?.status).toBe('settlement');
  });

  it('DOKU getOrderStatus: Mengembalikan 403 FORBIDDEN (tidak tertelan catch) saat booth lain mengakses order DB', async () => {
    const prismaMock: any = {
      payment: {
        findUnique: vi.fn().mockResolvedValue({
          orderId: 'ORD-FOREIGN-1',
          sessionId: 'SES-FOREIGN',
          grossAmount: 35000,
          transactionStatus: 'pending',
          settlementTime: null,
          expiryTime: new Date(Date.now() + 600_000),
          qrString: '000201',
          gatewayReferenceNo: 'REF-1',
          session: { kioskId: 'kiosk-owner-A' },
        }),
      },
    };

    const doku = new DokuService(prismaMock);
    await expect(doku.getOrderStatus('ORD-FOREIGN-1', 'kiosk-intruder-B')).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('Voucher: Menolak persentase >100% di schema & memblokir race condition kuota via atomic updateMany', async () => {
    const parsedBad = createVoucherSchema.safeParse({
      code: 'SUPER200',
      discountType: 'percentage',
      discountValue: 150,
      validUntil: new Date(Date.now() + 86400_000).toISOString(),
    });
    expect(parsedBad.success).toBe(false);

    const txMock: any = {
      voucher: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'v-1',
          code: 'PROMO1',
          isActive: true,
          usedCount: 0,
          usageLimit: 1,
          validFrom: new Date(Date.now() - 3600_000),
          validUntil: new Date(Date.now() + 3600_000),
          kioskId: null,
          partnerId: null,
        }),
        // Simulasikan transaksi paralel lain sudah menghabiskan kuota tepat sebelum UPDATE
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prismaMock: any = {
      $transaction: vi.fn(async (cb: any) => cb(txMock)),
    };

    const voucherService = new VoucherService(prismaMock);
    await expect(voucherService.recordVoucherUsage('PROMO1', 'SES-1')).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('AccessCode (PASS): Menolak sesi bukan AWAITING_PAYMENT & memblokir double-redemption paralel via atomic updateMany', async () => {
    const activePass = {
      id: 'ac-1',
      code: 'PASS-9999',
      type: 'SESSION',
      status: 'ACTIVE',
      amount: 35000,
      expiresAt: new Date(Date.now() + 3600_000),
      kioskId: 'kiosk-1',
      partnerId: 'partner-1',
      packageId: null,
      package: null,
      kiosk: { name: 'Booth 1', code: 'MJA-01' },
      partner: { name: 'Mitra 1' },
    };

    // 1. Sesi sudah COMPLETED -> ditolak 400
    const txCompleted: any = {
      accessCode: {
        findUnique: vi.fn().mockResolvedValue(activePass),
      },
      session: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'SES-DONE',
          kioskId: 'kiosk-1',
          state: 'COMPLETED',
          basePrice: 35000,
          packageId: null,
          package: null,
        }),
      },
    };
    const service1 = new AccessCodeService({ $transaction: (cb: any) => cb(txCompleted) } as any);
    await expect(
      service1.redeemAccessCode('SES-DONE', 'PASS-9999', { id: 'kiosk-1', partnerId: 'partner-1' })
    ).rejects.toMatchObject({ statusCode: 400 });

    // 2. Concurrent redemption -> updateMany count=0 -> ditolak 409
    const txRace: any = {
      accessCode: {
        findUnique: vi.fn().mockResolvedValue(activePass),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      session: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'SES-WAIT',
          kioskId: 'kiosk-1',
          state: 'AWAITING_PAYMENT',
          basePrice: 35000,
          packageId: null,
          package: null,
        }),
      },
    };
    const service2 = new AccessCodeService({ $transaction: (cb: any) => cb(txRace) } as any);
    await expect(
      service2.redeemAccessCode('SES-WAIT', 'PASS-9999', { id: 'kiosk-1', partnerId: 'partner-1' })
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('Rule 8 & Paper Guard: completeSessionSchema menolak Base64 data URI & retry completeSession tidak mendouble-decrement kertas', async () => {
    expect(
      completeSessionSchema.safeParse({
        finalPhotoUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      }).success
    ).toBe(false);

    expect(
      completeSessionSchema.safeParse({
        finalPhotoUrl: 'https://tampung.minja.my.id/MJA01-123/design_1.jpg',
      }).success
    ).toBe(true);

    const kioskUpdateMock = vi.fn();
    const prismaMock: any = {
      session: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'SES-ALREADY-DONE',
          kioskId: 'kiosk-1',
          state: 'COMPLETED',
          basePrice: 35000,
          totalPrice: 35000,
          additionalPrints: 0,
          additionalPrintCost: 0,
          totalPrints: 2,
          payments: [],
        }),
        update: vi.fn().mockResolvedValue({
          id: 'SES-ALREADY-DONE',
          packageId: null,
          packageName: 'Paket Basic',
          kioskId: 'kiosk-1',
          state: 'COMPLETED',
          basePrice: 35000,
          additionalPrints: 0,
          additionalPrintCost: 0,
          totalPrice: 35000,
          maxShots: 6,
          maxSelections: 3,
          totalPrints: 2,
          durationSeconds: 180,
          shotsTaken: 4,
          photosSelected: 3,
          photosPrinted: 2,
          createdAt: new Date(),
          completedAt: new Date(),
          expiresAt: new Date(Date.now() + 86400_000),
          package: null,
          payments: [],
        }),
      },
      kiosk: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'kiosk-1',
          disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
          paperRemaining: 100,
        }),
        update: kioskUpdateMock,
      },
    };

    const sessionService = new SessionService(prismaMock);
    await sessionService.completeSession(
      'SES-ALREADY-DONE',
      { shotsTaken: 4, photosSelected: 3, photosPrinted: 2 },
      'kiosk-1'
    );

    expect(kioskUpdateMock).not.toHaveBeenCalled();
  });

  it('WIB & Partner CSV: Rentang tanggal WIB 1 hari akurat, CSV tidak terpotong di 100 baris, dan multi-payment TEST_BYPASS terdeteksi', async () => {
    const singleDay = calculateWibDateRange('custom', '2026-12-28', '2026-12-28');
    expect(singleDay.rangeStart.toISOString()).toBe('2026-12-27T17:00:00.000Z');
    expect(singleDay.rangeEnd.toISOString()).toBe('2026-12-28T16:59:59.999Z');

    const startOnly = calculateWibDateRange('custom', '2026-12-01', undefined);
    expect(startOnly.rangeStart.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(startOnly.rangeEnd.getTime()).toBeGreaterThan(startOnly.rangeStart.getTime());

    const findManyMock = vi.fn().mockResolvedValue([
      {
        id: 'MJA01-20261228-0001',
        kioskId: 'kiosk-1',
        packageName: 'Paket Solo',
        additionalPrints: 0,
        totalPrice: 35000,
        state: 'COMPLETED',
        photosPrinted: 1,
        createdAt: new Date('2026-12-28T16:30:00.000Z'), // 23:30 WIB
        package: { id: 'pkg-1', name: 'Paket Solo' },
        kiosk: { id: 'kiosk-1', code: 'MJA-01', name: 'Booth 1' },
        accessCode: null,
        payments: [
          // Payment terbaru adalah qris, tapi payment sebelumnya TEST_BYPASS
          { id: 'p-2', orderId: 'ORD-2', paymentType: 'qris', transactionStatus: 'settlement', grossAmount: 10000 },
          { id: 'p-1', orderId: 'ORD-1', paymentType: 'TEST_BYPASS', transactionStatus: 'settlement', grossAmount: 0 },
        ],
      },
    ]);

    const prismaMock: any = {
      partner: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'partner-1',
          revenueSharePct: 70,
          kiosks: [{ id: 'kiosk-1', code: 'MJA-01', name: 'Booth 1' }],
        }),
      },
      session: {
        count: vi.fn().mockResolvedValue(1),
        findMany: findManyMock,
      },
    };

    const partnerService = new PartnerService(prismaMock);
    const csv = await partnerService.exportPartnerTransactionsCsv('partner-1', { period: 'today' });

    // Pastikan limit CSV 5000 tidak terpotong jadi 100
    expect(findManyMock).toHaveBeenCalledWith(expect.objectContaining({ take: 5000 }));
    // Multi-payment TEST_BYPASS terdeteksi (Mode Test (Rp 0), grossAmount=0)
    expect(csv).toContain('Bypass (Mode Test)');
    expect(csv).toContain('Mode Test (Rp 0)');
    // WIB 23.30 (bukan UTC 16.30)
    expect(csv).toMatch(/23[.:]30/);
  });

  it('Feature Flags & Expired Gallery Email Guard: Menolak email saat nonaktif, menolak akses galeri saat nonaktif, & menolak resend galeri kedaluwarsa', async () => {
    const prismaDisabled: any = {
      settings: {
        findFirst: vi.fn().mockResolvedValue({
          boothName: 'Minja',
          studioAddress: 'Jakarta',
          galleryEnabled: false,
          emailDeliveryEnabled: false,
        }),
      },
    };

    const delivery = new DeliveryService(prismaDisabled);
    await expect(delivery.sendEmailNotification('SES-1', 'a@b.com')).rejects.toMatchObject({ statusCode: 503 });
    await expect(delivery.verifyGalleryAccess('SES-1', '1234-abcdef')).rejects.toMatchObject({ statusCode: 503 });

    const prismaExpiredGallery: any = {
      session: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'SES-OLD',
          kiosk: { partnerId: 'partner-1', name: 'Booth 1' },
          gallery: {
            token: '1234-deadbeef',
            expiresAt: new Date(Date.now() - 3600_000),
          },
          deliveryJobs: [{ email: 'user@example.com', channel: 'email' }],
        }),
      },
    };
    const partnerService = new PartnerService(prismaExpiredGallery);
    await expect(partnerService.resendSessionEmail('partner-1', 'SES-OLD')).rejects.toMatchObject({
      statusCode: 410,
    });
  });
});
