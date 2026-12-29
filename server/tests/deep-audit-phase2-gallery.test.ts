// tests/deep-audit-phase2-gallery.test.ts
// Offline regression tests untuk Deep Audit Fase 2 (Mobile Gallery, ZIP Streaming, R2 & Cleanup):
// - B-K2: streamGalleryZip Transform backpressure, size-cap breach & R2 error/inactivity selalu melepaskan slot global (0 DoS leak)
// - B-T2: StorageService tanpa hardcoded tampung.minja.my.id & fail-closed saat R2_USE_SIGNED_URLS=true gagal signing
// - B-S2: Klasifikasi .webp sebagai raw_photo & dedupeKey tidak saling menimpa varian warna/BW
// - B-T3: GalleryProgressEngine memakai R2 LastModified anchor, tidak skip tunggu frame saat liveVideo=false, & tidak pernah 'done' saat count=0
// - B-T4: cleanupExpiredGalleries & cleanupAllExpiredGalleries anti-starvation backoff + batched DB delete
// - B-T6 & B-S1: delivery.routes tanpa Access-Control-Allow-Origin:*, menyertakan Content-Length, & /download-zip/preflight
// - B-S3: OwnerService.resendEmail menolak galeri kedaluwarsa (410 GALLERY_EXPIRED)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { StorageService } from '../src/services/storage.service.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { GalleryProgressEngine } from '../src/services/galleryProgressEngine.service.js';
import { SettingsService } from '../src/services/settings.service.js';
import { OwnerService } from '../src/services/owner.service.js';
import { deliveryRoutes } from '../src/routes/delivery.routes.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';

const DEFAULT_MAX_ZIP_BYTES = 150 * 1024 * 1024;

describe('Deep Audit Fase 2 — Mobile Gallery, ZIP Streaming, R2 & Cleanup (100% Offline)', () => {
  beforeEach(() => {
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
    process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
    process.env['NODE_ENV'] = 'test';
    process.env['S3_ENDPOINT'] = 'https://r2.example.invalid';
    process.env['S3_ACCESS_KEY'] = 'AKIA_TEST';
    process.env['S3_SECRET_KEY'] = 'SECRET_TEST';
    process.env['R2_PUBLIC_DOMAIN'] = '';
    process.env['R2_USE_SIGNED_URLS'] = 'true';
    reloadEnv();
    SettingsService.clearCache();
    DeliveryService.setMaxZipBytesForTesting(DEFAULT_MAX_ZIP_BYTES);
    DeliveryService.clearCleanupBackoffForTesting();
    DeliveryService.clearSecurityCachesForTesting();
  });

  afterEach(() => {
    DeliveryService.setMaxZipBytesForTesting(DEFAULT_MAX_ZIP_BYTES);
    DeliveryService.clearCleanupBackoffForTesting();
  });

  it('B-K2: streamGalleryZip selalu melepaskan slot global saat actual stream melebihi batas byte, error R2, atau stream macet (inactivity)', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const fullToken = '1234-abcdef1234567890abcdef12';

    const makePrisma = () => ({
      settings: { findFirst: async () => ({ galleryEnabled: true }) },
      gallery: {
        findUnique: async () => ({
          id: 'gal-zip-cap',
          sessionId: 'S-CAP',
          token: fullToken,
          expiresAt: future,
        }),
        update: async () => ({}),
      },
    });

    // 1) Actual bytes exceed MAX_ZIP_TOTAL_BYTES mid-stream (estimasi sizeBytes tidak dilaporkan / 0)
    DeliveryService.setMaxZipBytesForTesting(64);
    const svcCap = new DeliveryService(
      makePrisma() as any,
      {
        listSessionGalleryItems: async () => [
          { key: 'S-CAP/big.jpg', fileName: 'big.jpg', fileType: 'layout_4r', label: 'Frame', url: 'u', sizeBytes: 10 },
        ],
        getObjectStream: async () => Readable.from([Buffer.alloc(256, 0x41)]),
        getObjectBuffer: async () => null,
      } as any
    );

    const { archive: arch1 } = await svcCap.streamGalleryZip('S-CAP', fullToken);
    arch1.resume();
    await new Promise<void>((resolve) => {
      arch1.once('close', () => resolve());
      arch1.once('end', () => resolve());
      arch1.once('error', () => resolve());
      setTimeout(resolve, 400);
    });
    expect(DeliveryService.getActiveZipStreamsForTesting()).toBe(0);

    // 2) Stream R2 melempar error di tengah transfer
    DeliveryService.setMaxZipBytesForTesting(DEFAULT_MAX_ZIP_BYTES);
    const svcErr = new DeliveryService(
      makePrisma() as any,
      {
        listSessionGalleryItems: async () => [
          { key: 'S-CAP/err.jpg', fileName: 'err.jpg', fileType: 'layout_4r', label: 'Frame', url: 'u', sizeBytes: 100 },
        ],
        getObjectStream: async () =>
          new Readable({
            read() {
              this.destroy(new Error('Simulated R2 socket reset'));
            },
          }),
        getObjectBuffer: async () => null,
      } as any
    );

    const { archive: arch2 } = await svcErr.streamGalleryZip('S-CAP', fullToken);
    arch2.resume();
    await new Promise<void>((resolve) => {
      arch2.once('close', () => resolve());
      arch2.once('end', () => resolve());
      arch2.once('error', () => resolve());
      setTimeout(resolve, 400);
    });
    expect(DeliveryService.getActiveZipStreamsForTesting()).toBe(0);

    // 3) Stream R2 macet tanpa data -> fileInactivityMs watchdog membatalkan & melepas slot
    const svcStall = new DeliveryService(
      makePrisma() as any,
      {
        listSessionGalleryItems: async () => [
          { key: 'S-CAP/stall.mp4', fileName: 'stall.mp4', fileType: 'live_video', label: 'Live', url: 'u', sizeBytes: 100 },
        ],
        getObjectStream: async () =>
          new Readable({
            read() {
              // Sengaja tidak pernah push/end untuk mensimulasikan R2 hang
            },
          }),
        getObjectBuffer: async () => null,
      } as any
    );

    const { archive: arch3 } = await svcStall.streamGalleryZip('S-CAP', fullToken, {
      fileInactivityMs: 120,
      maxDurationMs: 500,
    });
    arch3.resume();
    await new Promise<void>((resolve) => setTimeout(resolve, 260));
    expect(DeliveryService.getActiveZipStreamsForTesting()).toBe(0);
  });

  it('B-T2: StorageService tidak memakai fallback hardcoded tampung.minja.my.id & fail-closed saat R2_USE_SIGNED_URLS=true gagal signing', async () => {
    const storage = new StorageService();
    expect(storage.getPublicDomain()).toBe('');

    // Ganti s3Client dengan objek rusak agar getSignedUrl gagal
    (storage as any).s3Client = { send: async () => ({}) };

    await expect(storage.getPresignedDownloadUrl('S-PRIV/design_1.jpg', 1800)).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('B-S2: StorageService mengklasifikasikan .webp sebagai raw_photo & mempertahankan varian warna/BW tanpa saling menimpa', async () => {
    process.env['R2_PUBLIC_DOMAIN'] = 'https://cdn.example.invalid';
    process.env['R2_USE_SIGNED_URLS'] = 'false';
    reloadEnv();

    const storage = new StorageService();
    const now = new Date();
    (storage as any).s3Client = {
      send: async () => ({
        Contents: [
          { Key: 'S-VAR/design_1_color.jpg', Size: 50000, LastModified: now },
          { Key: 'S-VAR/design_1_bw.jpg', Size: 45000, LastModified: now },
          { Key: 'S-VAR/pose_1.webp', Size: 30000, LastModified: now },
          { Key: 'S-VAR/pose_2.webp', Size: 32000, LastModified: now },
        ],
        IsTruncated: false,
      }),
    };

    const items = await storage.listSessionGalleryItems('S-VAR');
    const frames = items.filter((i) => i.fileType === 'layout_4r');
    const raws = items.filter((i) => i.fileType === 'raw_photo');

    expect(frames).toHaveLength(2);
    expect(frames.map((f) => f.fileName).sort()).toEqual(['design_1_bw.jpg', 'design_1_color.jpg']);
    expect(raws).toHaveLength(2);
    expect(raws.map((r) => r.fileName).sort()).toEqual(['pose_1.webp', 'pose_2.webp']);
    expect(raws[0].lastModifiedMs).toBe(now.getTime());
  });

  it('B-T3: GalleryProgressEngine memakai R2 LastModified sebagai jangkar, tetap tunggu frame saat liveVideo=false, & tidak pernah done saat count=0', async () => {
    const storage = new StorageService();
    const engine = new GalleryProgressEngine(storage);
    const oldCreatedAt = new Date(Date.now() - 120_000); // Dibuat 2 menit lalu
    const justUploadedMs = Date.now() - 3_000; // Baru mulai upload 3 detik lalu

    // 1) Raw photo baru masuk 3 detik lalu meski gallery.createdAt 2 menit lalu -> wajib tetap processing menunggu frame!
    vi.spyOn(storage, 'listSessionGalleryItems').mockResolvedValueOnce([
      {
        key: 'S-DELAY/pose_1.jpg',
        fileName: 'pose_1.jpg',
        fileType: 'raw_photo',
        label: 'Single Cut',
        url: '/p1',
        sizeBytes: 1000,
        lastModifiedMs: justUploadedMs,
      },
    ]);
    const report1 = await engine.computeSessionProgress('S-DELAY', oldCreatedAt, { expectLiveVideo: false });
    expect(report1.status).toBe('processing');
    expect(report1.steps.frameLayouts.status).toBe('processing');

    // 2) Video masuk tanpa frame setelah grace period lewat -> status ready tapi frameLayouts TIDAK BOLEH 'done' dengan count:0!
    const staleUploadMs = Date.now() - 120_000;
    vi.spyOn(storage, 'listSessionGalleryItems').mockResolvedValueOnce([
      {
        key: 'S-NOFRAME/live.mp4',
        fileName: 'live.mp4',
        fileType: 'live_video',
        label: 'Live Motion',
        url: '/v1',
        sizeBytes: 5000,
        lastModifiedMs: staleUploadMs,
      },
    ]);
    const report2 = await engine.computeSessionProgress('S-NOFRAME', oldCreatedAt, { expectLiveVideo: true });
    expect(report2.status).toBe('ready');
    expect(report2.steps.frameLayouts.count).toBe(0);
    expect(report2.steps.frameLayouts.status).toBe('waiting');
    expect(report2.steps.studioPhotos.count).toBe(0);
    expect(report2.steps.studioPhotos.status).toBe('waiting');
    expect(report2.steps.liveVideo.status).toBe('done');
  });

  it('B-T4: cleanupAllExpiredGalleries melompati baris gagal R2 (anti-starvation) & memakai batch deleteMany', async () => {
    const allRows = [
      { id: 'gal-poison-1', sessionId: 'S-POISON-1' },
      { id: 'gal-ok-2', sessionId: 'S-OK-2' },
      { id: 'gal-ok-3', sessionId: 'S-OK-3' },
    ];
    const remaining = [...allRows];
    const deleteManyCalls: string[][] = [];

    const prismaMock = {
      gallery: {
        findMany: vi.fn(async ({ where, take }: any) => {
          const notIn: string[] = where?.id?.notIn || [];
          return remaining.filter((r) => !notIn.includes(r.id)).slice(0, take);
        }),
        deleteMany: vi.fn(async ({ where }: any) => {
          const ids: string[] = where?.id?.in || [];
          deleteManyCalls.push(ids);
          for (const id of ids) {
            const idx = remaining.findIndex((r) => r.id === id);
            if (idx >= 0) remaining.splice(idx, 1);
          }
          return { count: ids.length };
        }),
        delete: vi.fn(),
      },
      deliveryJob: {
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    };

    const storageMock = {
      isCloudStorageActive: () => true,
      deleteSessionObjects: vi.fn(async (sessionId: string) => {
        if (sessionId === 'S-POISON-1') {
          throw new Error('R2 persistent error on poisoned object');
        }
        return 4;
      }),
    };

    const svc = new DeliveryService(prismaMock as any, storageMock as any);
    const summary = await svc.cleanupAllExpiredGalleries(2, 5);

    // Meski baris pertama selalu gagal R2 di batch 1, batch 2 tetap jalan & membersihkan gal-ok-3
    expect(summary.expiredCount).toBe(2);
    expect(summary.r2DeletedObjects).toBe(8);
    expect(remaining.map((r) => r.id)).toEqual(['gal-poison-1']);
    expect(deleteManyCalls.flat().sort()).toEqual(['gal-ok-2', 'gal-ok-3']);
    expect(prismaMock.gallery.delete).not.toHaveBeenCalled();

    // Panggilan cron berikutnya otomatis melompati gal-poison-1 via backoff in-memory
    const nextRun = await svc.cleanupExpiredGalleries(10);
    expect(nextRun.scannedCount).toBe(0);
    expect(nextRun.expiredCount).toBe(0);
  });

  it('B-T6 & B-S1: /download menghapus wildcard ACAO:*, mengirim Content-Length, & /download-zip/preflight memvalidasi ketersediaan ZIP', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const past = new Date(Date.now() - 3600 * 1000);
    const fullToken = '2468-abcdef1234567890abcdef12';
    let currentExpires = future;

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      settings: { findFirst: async () => ({ galleryEnabled: true }) },
      gallery: {
        findUnique: async () => ({
          id: 'gal-dl-p2',
          sessionId: 'S-DL-P2',
          token: fullToken,
          expiresAt: currentExpires,
        }),
      },
    } as any);
    await app.register(deliveryRoutes);

    const origGetStream = StorageService.prototype.getObjectStream;
    const origListItems = StorageService.prototype.listSessionGalleryItems;

    StorageService.prototype.getObjectStream = async () => {
      const payload = Buffer.from('jpeg-binary-payload-12345');
      const r = Readable.from([payload]);
      (r as any)._contentLength = payload.length;
      return r;
    };
    StorageService.prototype.listSessionGalleryItems = async () => [
      {
        key: 'S-DL-P2/design_1.jpg',
        fileName: 'design_1.jpg',
        fileType: 'layout_4r',
        label: 'Frame',
        url: 'https://signed.example/design_1.jpg',
        sizeBytes: 25000,
      },
    ];

    try {
      const dlRes = await app.inject({
        method: 'GET',
        url: `/api/public/gallery/S-DL-P2/download/design_1.jpg?token=${fullToken}`,
      });
      expect(dlRes.statusCode).toBe(200);
      expect(dlRes.headers['access-control-allow-origin']).toBeUndefined();
      expect(dlRes.headers['content-length']).toBe('25');

      const preflightOk = await app.inject({
        method: 'GET',
        url: `/api/public/gallery/S-DL-P2/download-zip/preflight?token=${fullToken}`,
      });
      expect(preflightOk.statusCode).toBe(200);
      const bodyOk = preflightOk.json();
      expect(bodyOk.success).toBe(true);
      expect(bodyOk.data.ready).toBe(true);
      expect(bodyOk.data.totalFiles).toBe(1);

      // Saat galeri sudah expired, preflight mengembalikan 410 agar frontend tidak menavigasi ke raw JSON
      currentExpires = past;
      const preflightExp = await app.inject({
        method: 'GET',
        url: `/api/public/gallery/S-DL-P2/download-zip/preflight?token=${fullToken}`,
      });
      expect(preflightExp.statusCode).toBe(410);
    } finally {
      StorageService.prototype.getObjectStream = origGetStream;
      StorageService.prototype.listSessionGalleryItems = origListItems;
      await app.close();
    }
  });

  it('B-S3: OwnerService.resendEmail menolak pengiriman ulang email untuk galeri yang sudah kedaluwarsa (410)', async () => {
    const ownerSvc = new OwnerService({
      session: {
        findUnique: async () => ({
          id: 'S-EXP-MAIL',
          kiosk: { name: 'Booth 1' },
          deliveryJobs: [{ channel: 'email', email: 'user@example.com' }],
          gallery: {
            token: '9999-abcdef1234567890abcdef12',
            expiresAt: new Date(Date.now() - 3600 * 1000),
          },
        }),
      },
    } as any);

    await expect(ownerSvc.resendEmail('S-EXP-MAIL')).rejects.toMatchObject({
      statusCode: 410,
    });
  });
});
