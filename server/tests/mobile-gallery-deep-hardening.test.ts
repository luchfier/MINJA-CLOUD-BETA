// tests/mobile-gallery-deep-hardening.test.ts
// Offline regression tests untuk Mobile Gallery Deep Forensic Audit & Hardening:
// 1. StorageService.listSessionGalleryItems: tolak 0-byte/folder/dotfile/non-media, dedupe .webm per-basename,
//    lempar 503 saat ListObjectsV2 gagal (anti wipe galeri), skip per-item jika signing 1 file gagal, & hormati skipSigning
// 2. StorageService.getObjectStream: connect/header timeout dibatalkan begitu header tiba (stream lambat tidak dipotong),
//    tetapi hang sebelum header tetap dibatalkan
// 3. StorageService.resolveSessionObjectKey: tolak traversal & mismatch basename pada ?key=
// 4. DeliveryService.streamGalleryZip: reservasi slot sinkron (anti TOCTOU >3), rilis slot pada error pre-stream,
//    tanpa fallback getObjectBuffer RAM, & memanggil onFatalError + archive.destroy saat stream gagal
// 5. delivery.routes: tolak ekstensi non-media pada /download/:fileName, SSR /s/:id pakai function replacer ($&/$1 aman),
//    Cache-Control: private, no-store, TTL og:image 48 jam, dan /download-zip tidak menelan error non-AppError jadi 400
// 6. SessionService.completeSession: perpanjang Session.expiresAt (dari 15 mnt) ke retentionHours pada branch UPDATE
// 7. SettingsService default brand MinjaBooth & redaksi ?token= di globalErrorHandler

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { StorageService } from '../src/services/storage.service.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { SessionService } from '../src/services/session.service.js';
import { SettingsService } from '../src/services/settings.service.js';
import { deliveryRoutes } from '../src/routes/delivery.routes.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';

const DEFAULT_MAX_ZIP_BYTES = 150 * 1024 * 1024;

describe('Mobile Gallery Deep Hardening — Offline Regression Suite', () => {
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
    vi.restoreAllMocks();
    DeliveryService.setMaxZipBytesForTesting(DEFAULT_MAX_ZIP_BYTES);
    DeliveryService.clearCleanupBackoffForTesting();
  });

  it('1. listSessionGalleryItems menolak 0-byte/folder/dotfile/non-media, dedupe .webm per-basename, lempar 503 saat R2 down, & isolasi error signing', async () => {
    const storage = new StorageService();
    const now = new Date();

    // 1a) Filter ketat + per-basename .webm dedupe + skipSigning
    (storage as any).s3Client = {
      send: async () => ({
        Contents: [
          { Key: 'S-MG/', Size: 0, LastModified: now }, // folder marker -> reject
          { Key: 'S-MG/.r2-synced.json', Size: 2048, LastModified: now }, // dotfile -> reject
          { Key: 'S-MG/archive.zip', Size: 50000, LastModified: now }, // non-media -> reject
          { Key: 'S-MG/meta.json', Size: 500, LastModified: now }, // non-media -> reject
          { Key: 'S-MG/empty.jpg', Size: 0, LastModified: now }, // 0-byte -> reject
          { Key: 'S-MG/tiny.jpg', Size: 50, LastModified: now }, // <100 byte -> reject
          { Key: 'S-MG/design_1.jpg', Size: 25000, LastModified: now }, // valid frame
          { Key: 'S-MG/slideshow.mp4', Size: 90000, LastModified: now }, // valid mp4
          { Key: 'S-MG/slideshow.webm', Size: 85000, LastModified: now }, // same stem as slideshow.mp4 -> skip
          { Key: 'S-MG/live_frame_1.webm', Size: 75000, LastModified: now }, // different stem -> KEEP!
        ],
        IsTruncated: false,
      }),
    };

    const signSpy = vi.spyOn(storage, 'getPresignedDownloadUrl');
    const itemsNoSign = await storage.listSessionGalleryItems('S-MG', { skipSigning: true });
    expect(signSpy).not.toHaveBeenCalled();
    expect(itemsNoSign.map((i) => i.fileName).sort()).toEqual([
      'design_1.jpg',
      'live_frame_1.webm',
      'slideshow.mp4',
    ]);
    expect(itemsNoSign.every((i) => i.url === '')).toBe(true);

    // 1b) Isolasi error signing per objek: 1 objek gagal sign, sisanya tetap kembali
    signSpy.mockImplementation(async (key: string) => {
      if (key.endsWith('slideshow.mp4')) {
        throw new Error('Transient signing failure');
      }
      return `https://signed.example.invalid/${encodeURIComponent(key)}`;
    });
    const itemsPartialSign = await storage.listSessionGalleryItems('S-MG');
    expect(itemsPartialSign.map((i) => i.fileName).sort()).toEqual([
      'design_1.jpg',
      'live_frame_1.webm',
    ]);

    // 1c) Error ListObjectsV2 harus melempar AppError 503 (bukan array kosong [])
    (storage as any).s3Client = {
      send: async () => {
        throw new Error('R2 network unreachable');
      },
    };
    await expect(storage.listSessionGalleryItems('S-MG')).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('2. getObjectStream membatalkan connect timeout setelah header tiba agar stream lambat tetap tuntas, dan abort saat header macet', async () => {
    const storage = new StorageService();

    // 2a) Header tiba cepat (5ms), tapi body mengalir lambat (120ms > connectTimeoutMs 50ms) -> wajib selesai penuh!
    (storage as any).s3Client = {
      send: async (_cmd: any, opts: { abortSignal?: AbortSignal }) => {
        const body = new Readable({
          read() {
            // dorong potongan secara bertahap melampaui connectTimeoutMs
          },
        });
        setTimeout(() => {
          if (opts?.abortSignal?.aborted) {
            body.destroy(new Error('Aborted unexpectedly after headers'));
            return;
          }
          body.push(Buffer.from('chunk-1-'));
        }, 70);
        setTimeout(() => {
          if (opts?.abortSignal?.aborted) {
            body.destroy(new Error('Aborted unexpectedly after headers'));
            return;
          }
          body.push(Buffer.from('chunk-2'));
          body.push(null);
        }, 120);
        return { Body: body, ContentLength: 15, ContentType: 'video/mp4' };
      },
    };

    const stream = await storage.getObjectStream('S-SLOW/live.mp4', 50);
    expect(stream).not.toBeNull();
    expect((stream as any)._contentLength).toBe(15);

    const chunks: Buffer[] = [];
    for await (const ch of stream!) {
      chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    }
    expect(Buffer.concat(chunks).toString('utf8')).toBe('chunk-1-chunk-2');

    // 2b) Header macet melampaui connectTimeoutMs (40ms) -> abort & kembalikan null
    let sawAbort = false;
    (storage as any).s3Client = {
      send: (_cmd: any, opts: { abortSignal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          opts?.abortSignal?.addEventListener('abort', () => {
            sawAbort = true;
            reject(new Error('Aborted on connect timeout'));
          });
        }),
    };

    const timedOut = await storage.getObjectStream('S-HANG/live.mp4', 40);
    expect(timedOut).toBeNull();
    expect(sawAbort).toBe(true);
  });

  it('3. resolveSessionObjectKey menolak path traversal & basename tidak cocok, tetapi mendukung subfolder valid', async () => {
    const storage = new StorageService();

    // Valid nested key dengan basename identik
    expect(await storage.resolveSessionObjectKey('S-100', 'frame_1.jpg', 'nested/frame_1.jpg')).toBe(
      'S-100/nested/frame_1.jpg'
    );
    // Basename berbeda -> tolak relativeKey dan fallback ke root sesi
    expect(await storage.resolveSessionObjectKey('S-100', 'frame_1.jpg', 'nested/secret.jpg')).toBe(
      'S-100/frame_1.jpg'
    );
    // Path traversal .. -> tolak
    expect(await storage.resolveSessionObjectKey('S-100', 'frame_1.jpg', '../S-OTHER/frame_1.jpg')).toBe(
      'S-100/frame_1.jpg'
    );
  });

  it('4. streamGalleryZip menegakkan reservasi slot sinkron (anti TOCTOU >3), rilis slot pre-stream, tanpa fallback RAM buffer, & panggil onFatalError', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const fullToken = '4321-abcdef1234567890abcdef12';

    const makePrisma = () => ({
      settings: { findFirst: async () => ({ galleryEnabled: true }) },
      gallery: {
        findUnique: async () => ({
          id: 'gal-zip-hard',
          sessionId: 'S-ZIPH',
          token: fullToken,
          expiresAt: future,
        }),
        update: async () => ({}),
      },
    });

    // 4a) TOCTOU concurrency guard: 4 panggilan paralel saat listSessionGalleryItems masih pending -> 3 lolos, ke-4 wajib 503
    let releaseListing!: () => void;
    const listingGate = new Promise<void>((r) => {
      releaseListing = r;
    });
    const listCalls: Array<any> = [];
    const storageConcurrent = {
      listSessionGalleryItems: vi.fn(async (_sid: string, opts?: any) => {
        listCalls.push(opts);
        await listingGate;
        return [
          {
            key: 'S-ZIPH/frame_1.jpg',
            fileName: 'frame_1.jpg',
            fileType: 'layout_4r',
            label: 'Frame',
            url: '',
            sizeBytes: 512,
          },
        ];
      }),
      getObjectStream: vi.fn(async () => Readable.from([Buffer.alloc(512, 0x42)])),
      getObjectBuffer: vi.fn(async () => Buffer.alloc(512, 0x42)),
    };

    const svcConcurrent = new DeliveryService(makePrisma() as any, storageConcurrent as any);
    const p1 = svcConcurrent.streamGalleryZip('S-ZIPH', fullToken);
    const p2 = svcConcurrent.streamGalleryZip('S-ZIPH', fullToken);
    const p3 = svcConcurrent.streamGalleryZip('S-ZIPH', fullToken);
    const p4 = svcConcurrent.streamGalleryZip('S-ZIPH', fullToken);
    // Pasang Promise.allSettled segera agar penolakan cepat p4 (503) langsung tertangani tanpa UnhandledRejection
    const settledPromise = Promise.allSettled([p1, p2, p3, p4]);

    // Tunggu beberapa tick agar 3 panggilan mencapai await listSessionGalleryItems & panggilan ke-4 ditolak 503
    await new Promise((r) => setTimeout(r, 30));
    expect(DeliveryService.getActiveZipStreamsForTesting()).toBe(3);

    releaseListing();
    const settled = await settledPromise;
    const fulfilled = settled.filter((s) => s.status === 'fulfilled') as Array<
      PromiseFulfilledResult<Awaited<ReturnType<DeliveryService['streamGalleryZip']>>>
    >;
    const rejected = settled.filter((s) => s.status === 'rejected') as Array<PromiseRejectedResult>;

    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ statusCode: 503 });
    expect(listCalls.every((o) => o?.skipSigning === true)).toBe(true);

    // Selesaikan semua 3 archive -> slot wajib kembali ke 0
    await Promise.all(
      fulfilled.map(
        ({ value }) =>
          new Promise<void>((resolve) => {
            value.archive.resume();
            value.archive.once('end', () => resolve());
            value.archive.once('close', () => resolve());
            setTimeout(resolve, 400);
          })
      )
    );
    expect(DeliveryService.getActiveZipStreamsForTesting()).toBe(0);

    // 4b) Pre-stream error (kosong -> 404) wajib langsung melepaskan slot
    const svcEmpty = new DeliveryService(makePrisma() as any, {
      listSessionGalleryItems: async () => [],
      getObjectStream: async () => null,
      getObjectBuffer: async () => null,
    } as any);
    await expect(svcEmpty.streamGalleryZip('S-ZIPH', fullToken)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(DeliveryService.getActiveZipStreamsForTesting()).toBe(0);

    // 4c) getObjectStream gagal (null setelah retry) -> TIDAK boleh fallback ke getObjectBuffer, wajib panggil onFatalError & lepas slot
    const getBufferSpy = vi.fn(async () => Buffer.from('MUST_NOT_BE_USED'));
    const getStreamSpy = vi.fn(async () => null);
    const fatalErrors: Error[] = [];

    const svcNoBufferFallback = new DeliveryService(makePrisma() as any, {
      listSessionGalleryItems: async () => [
        {
          key: 'S-ZIPH/missing.jpg',
          fileName: 'missing.jpg',
          fileType: 'layout_4r',
          label: 'Frame',
          url: '',
          sizeBytes: 1024,
        },
      ],
      getObjectStream: getStreamSpy,
      getObjectBuffer: getBufferSpy,
    } as any);

    const { archive } = await svcNoBufferFallback.streamGalleryZip('S-ZIPH', fullToken, {
      onFatalError: (err) => fatalErrors.push(err),
    });
    archive.resume();
    await new Promise((r) => setTimeout(r, 150));

    expect(getStreamSpy).toHaveBeenCalledTimes(2); // 1x awal + 1x retry ringan
    expect(getBufferSpy).not.toHaveBeenCalled();
    expect(fatalErrors.length).toBeGreaterThanOrEqual(1);
    expect(DeliveryService.getActiveZipStreamsForTesting()).toBe(0);

    // 4d) checkGalleryZipAvailability juga wajib menggunakan skipSigning: true
    const preflightListSpy = vi.fn(async () => [
      {
        key: 'S-ZIPH/frame_1.jpg',
        fileName: 'frame_1.jpg',
        fileType: 'layout_4r',
        label: 'Frame',
        url: '',
        sizeBytes: 2048,
      },
    ]);
    const svcPreflight = new DeliveryService(makePrisma() as any, {
      listSessionGalleryItems: preflightListSpy,
    } as any);
    const preInfo = await svcPreflight.checkGalleryZipAvailability('S-ZIPH', fullToken);
    expect(preInfo.ready).toBe(true);
    expect(preflightListSpy).toHaveBeenCalledWith('S-ZIPH', { skipSigning: true });
  });

  it('5. delivery.routes menolak ekstensi non-media pada /download/:fileName & /download-zip tidak mengubah error tak terduga jadi 400', async () => {
    const app = Fastify({ logger: false });
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const fullToken = '9999-abcdef1234567890abcdef12';

    app.decorate('prisma', {
      settings: { findFirst: async () => ({ galleryEnabled: true }) },
      gallery: {
        findUnique: async () => ({
          id: 'gal-rt-1',
          sessionId: 'S-RT1',
          token: fullToken,
          expiresAt: future,
        }),
        update: async () => ({}),
      },
    } as any);
    app.setErrorHandler(globalErrorHandler);
    await app.register(deliveryRoutes);
    await app.ready();

    // 5a) Ekstensi non-media (.zip / .txt) pada /download/:fileName wajib ditolak 404
    const badZipRes = await app.inject({
      method: 'GET',
      url: `/api/public/gallery/S-RT1/download/evil.zip?token=${fullToken}`,
    });
    expect(badZipRes.statusCode).toBe(404);

    const badTxtRes = await app.inject({
      method: 'GET',
      url: `/api/public/gallery/S-RT1/download/notes.txt?token=${fullToken}`,
    });
    expect(badTxtRes.statusCode).toBe(404);

    // 5b) Unexpected non-AppError pada /download-zip wajib berstatus 500 (bukan 400!)
    vi.spyOn(DeliveryService.prototype, 'streamGalleryZip').mockRejectedValueOnce(
      new Error('Unexpected database socket crash')
    );
    const crashZipRes = await app.inject({
      method: 'GET',
      url: `/api/public/gallery/S-RT1/download-zip?token=${fullToken}`,
    });
    expect(crashZipRes.statusCode).toBe(500);

    // 5c) SSR /s/:sessionId?token=... wajib Cache-Control: private, no-store, judul MinjaBooth, dan aman terhadap karakter $&/$1 pada URL OG
    const listSpy = vi
      .spyOn(StorageService.prototype, 'listSessionGalleryItems')
      .mockResolvedValueOnce([
        {
          key: 'S-RT1/frame_1.jpg',
          fileName: 'frame_1.jpg',
          fileType: 'layout_4r',
          label: 'Photo Frame',
          url: '',
          sizeBytes: 25000,
        },
      ]);
    const signSpy = vi
      .spyOn(StorageService.prototype, 'getPresignedDownloadUrl')
      .mockResolvedValueOnce('https://r2.example.invalid/S-RT1/frame_1.jpg?sig=abc$&123$1xyz');

    const htmlRes = await app.inject({
      method: 'GET',
      url: `/s/S-RT1?token=${fullToken}`,
      headers: { host: 'gallery.minja.my.id' },
    });
    expect(htmlRes.statusCode).toBe(200);
    expect(htmlRes.headers['cache-control']).toBe('private, no-store');
    expect(htmlRes.body).toContain('Galeri MinjaBooth');
    expect(htmlRes.body).toContain('sig=abc$&amp;123$1xyz');
    expect(htmlRes.body).not.toContain('content="<meta'); // pastikan $& tidak menyisipkan ulang tag meta!
    expect(listSpy).toHaveBeenCalledWith('S-RT1', { skipSigning: true });
    expect(signSpy).toHaveBeenCalledWith('S-RT1/frame_1.jpg', 48 * 3600);

    await app.close();
  });

  it('6. SessionService.completeSession memperpanjang Session.expiresAt dari 15 menit awal ke retentionHours (48 jam) pada branch UPDATE', async () => {
    const shortInitialExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 menit lagi
    let capturedUpdateData: any = null;

    const prismaMock = {
      settings: {
        findFirst: async () => ({
          boothName: 'MinjaBooth',
          retentionHours: 48,
          galleryEnabled: true,
          emailDeliveryEnabled: true,
        }),
      },
      session: {
        findUnique: async () => ({
          id: 'S-EXP-UPD',
          packageId: 'pkg-1',
          packageName: 'Paket Studio',
          kioskId: 'kiosk-1',
          state: 'ACTIVE',
          basePrice: 35000,
          totalPrice: 35000,
          additionalPrints: 0,
          additionalPrintCost: 0,
          expiresAt: shortInitialExpiry,
          payments: [],
        }),
        update: async ({ data }: any) => {
          capturedUpdateData = data;
          return {
            id: 'S-EXP-UPD',
            createdAt: new Date(),
            ...data,
            package: null,
            payments: [],
          };
        },
      },
      payment: {
        findUnique: async () => null,
        upsert: async () => ({}),
      },
    };

    const sessionSvc = new SessionService(prismaMock as any);
    await sessionSvc.completeSession('S-EXP-UPD', {
      shotsTaken: 4,
      photosSelected: 4,
      photosPrinted: 1,
    });

    expect(capturedUpdateData).not.toBeNull();
    expect(capturedUpdateData.expiresAt).toBeInstanceOf(Date);
    const hoursExtended = (capturedUpdateData.expiresAt.getTime() - Date.now()) / (3600 * 1000);
    expect(hoursExtended).toBeGreaterThan(47);
    expect(hoursExtended).toBeLessThanOrEqual(48.1);
  });

  it('7. SettingsService default boothName adalah MinjaBooth & globalErrorHandler meredaksi ?token= di log error', async () => {
    const prismaEmpty = {
      settings: { findFirst: async () => null },
    };
    const meta = await SettingsService.getCachedOperationalMeta(prismaEmpty as any);
    expect(meta.boothName).toBe('MinjaBooth');

    const loggedPayloads: Array<any> = [];
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
      vi.spyOn(req.log, 'error').mockImplementation((...args: any[]) => {
        loggedPayloads.push(args);
      });
    });
    app.setErrorHandler(globalErrorHandler);
    app.get('/test-token-leak', async () => {
      throw new Error('Synthetic 500 error');
    });
    await app.ready();

    const res = await app.inject({
      method: 'GET',
      url: '/test-token-leak?token=5555-TOPSECRETTOKEN123456&foo=bar',
    });
    expect(res.statusCode).toBe(500);
    const serialized = JSON.stringify(loggedPayloads);
    expect(serialized).not.toContain('5555-TOPSECRETTOKEN123456');
    expect(serialized).toContain('token=[REDACTED]');

    await app.close();
  });
});
