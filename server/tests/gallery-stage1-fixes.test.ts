// tests/gallery-stage1-fixes.test.ts
// Verifikasi Tahap 1 (/gaskanpertahap Gallery Audit):
// 1. StorageService: anti-kolisi layout_live_4r_1 vs _2, URL-encoding path, subfolder ?key=
// 2. DeliveryService.lookupGallery: multi-booth take:100, prioritas aktif vs expired, & guard galleryEnabled=false
// 3. DeliveryService.getGalleryStatus: trackAccess increments accessCount pada scan QR awal
// 4. DeliveryService.streamGalleryZip: sequential R2 streaming dengan store:true menghasilkan ZIP valid
// 5. delivery.routes: download subfolder + RFC 6266 Content-Disposition

import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { StorageService } from '../src/services/storage.service.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { SettingsService } from '../src/services/settings.service.js';
import { deliveryRoutes } from '../src/routes/delivery.routes.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
process.env['S3_ENDPOINT'] = 'https://r2.example.invalid';
process.env['S3_ACCESS_KEY'] = 'AKIA_TEST';
process.env['S3_SECRET_KEY'] = 'SECRET_TEST';
process.env['R2_PUBLIC_DOMAIN'] = 'https://tampung.minja.my.id';
process.env['R2_USE_SIGNED_URLS'] = 'false';
reloadEnv();

describe('Gallery Stage 1 Backend & R2 Fixes (100% Offline)', () => {
  beforeEach(() => {
    reloadEnv();
    SettingsService.clearCache();
  });

  it('1. StorageService memisahkan layout_live_4r_1 & _2, meng-encode URL, dan mendukung subfolder ?key=', async () => {
    const storage = new StorageService();
    (storage as any).s3Client = {
      send: async () => ({
        Contents: [
          { Key: 'MJA-20261124-0001/layout_live_4r_1.mp4', Size: 2048000 },
          { Key: 'MJA-20261124-0001/layout_live_4r_2.mp4', Size: 2049000 },
          { Key: 'MJA-20261124-0001/raw/pose #1 copy.jpg', Size: 512000 },
        ],
        IsTruncated: false,
      }),
    };

    const items = await storage.listSessionGalleryItems('MJA-20261124-0001');
    const liveVideos = items.filter((i) => i.fileType === 'live_video');
    expect(liveVideos).toHaveLength(2);

    const nestedPhoto = items.find((i) => i.fileName === 'pose #1 copy.jpg');
    expect(nestedPhoto).toBeDefined();
    expect(nestedPhoto!.url).toBe('https://tampung.minja.my.id/MJA-20261124-0001/raw/pose%20%231%20copy.jpg');
    expect(nestedPhoto!.downloadUrl).toContain('?key=raw%2Fpose%20%231%20copy.jpg');
  });

  it('2. lookupGallery menemukan sesi di antara 15 booth bersuffix sama & menolak saat galleryEnabled=false', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const past = new Date(Date.now() - 3600 * 1000);

    const galleries = Array.from({ length: 15 }, (_, idx) => ({
      id: `gal-${idx}`,
      sessionId: `BTH${idx + 1}-20261124-0001`,
      token: `${String(1000 + idx)}-abcdef1234567890abcdef12`,
      expiresAt: future,
      createdAt: new Date(Date.now() - 120 * 1000 - idx * 1000),
      session: { kiosk: { location: `Mall ${idx + 1}` } },
    }));
    // Tambah sesi expired lama dengan PIN sama seperti target (1014) untuk memastikan yang aktif diprioritaskan
    galleries.unshift({
      id: 'gal-old-exp',
      sessionId: 'BTH0-20261120-0001',
      token: '1014-oldexpiredtoken12345678',
      expiresAt: past,
      createdAt: new Date(),
      session: { kiosk: { location: 'Mall Lama' } },
    });

    let capturedTake = 0;
    let galleryEnabledFlag = true;
    const storageMock = {
      listSessionGalleryItems: async () => [
        {
          key: 'BTH15-20261124-0001/design_1.jpg',
          fileName: 'design_1.jpg',
          fileType: 'layout_4r',
          label: 'Photo Frame',
          url: 'https://tampung.minja.my.id/BTH15-20261124-0001/design_1.jpg',
        },
      ],
    };

    const svc = new DeliveryService(
      {
        settings: {
          findFirst: async () => ({ galleryEnabled: galleryEnabledFlag, studioAddress: 'Studio' }),
        },
        gallery: {
          findMany: async ({ take }: any) => {
            capturedTake = take;
            return galleries.slice(0, take);
          },
          update: async () => ({}),
        },
      } as any,
      storageMock as any
    );

    const found = await svc.lookupGallery('0001', '1014');
    expect(capturedTake).toBe(100);
    expect(found.status).toBe('ready');
    expect(found.sessionId).toBe('BTH15-20261124-0001');

    // Saat Owner menonaktifkan galeri global (updateSettings otomatis memanggil SettingsService.clearCache())
    galleryEnabledFlag = false;
    SettingsService.clearCache();
    await expect(svc.lookupGallery('0001', '1014')).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('3. getGalleryStatus menaikkan accessCount hanya ketika trackAccess=true dan status ready', async () => {
    let increments = 0;
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const oldCreatedAt = new Date(Date.now() - 120 * 1000);
    const storageMock = {
      listSessionGalleryItems: async () => [
        {
          key: 'S-QR-1/design_1.jpg',
          fileName: 'design_1.jpg',
          fileType: 'layout_4r',
          label: 'Photo Frame',
          url: 'https://tampung.minja.my.id/S-QR-1/design_1.jpg',
        },
      ],
    };

    const svc = new DeliveryService(
      {
        settings: { findFirst: async () => ({ galleryEnabled: true, studioAddress: 'Studio' }) },
        gallery: {
          findUnique: async () => ({
            id: 'gal-qr-1',
            sessionId: 'S-QR-1',
            token: '4321-abcdef1234567890abcdef12',
            expiresAt: future,
            createdAt: oldCreatedAt,
            session: { kiosk: { location: 'Booth QR' } },
          }),
          update: async () => {
            increments++;
            return {};
          },
        },
      } as any,
      storageMock as any
    );

    // Direct endpoint wajib memakai token kriptografis penuh (menolak PIN 4-digit saja untuk mencegah brute-force)
    await expect(svc.getGalleryStatus('S-QR-1', '4321', { trackAccess: false })).rejects.toMatchObject({
      statusCode: 403,
    });

    await svc.getGalleryStatus('S-QR-1', '4321-abcdef1234567890abcdef12', { trackAccess: false });
    expect(increments).toBe(0);

    await svc.getGalleryStatus('S-QR-1', '4321-abcdef1234567890abcdef12', { trackAccess: true });
    expect(increments).toBe(1);
  });

  it('4. streamGalleryZip men-stream file R2 secara berurutan (1 socket per waktu) dengan store:true', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    let activeStreams = 0;
    let maxConcurrentStreams = 0;

    const storageMock = {
      listSessionGalleryItems: async () => [
        { key: 'S-ZIP/design_1.jpg', fileName: 'design_1.jpg', fileType: 'layout_4r', label: 'Frame', url: 'u1' },
        { key: 'S-ZIP/pose_1.jpg', fileName: 'pose_1.jpg', fileType: 'raw_photo', label: 'Raw', url: 'u2' },
      ],
      getObjectStream: async (key: string) => {
        activeStreams++;
        maxConcurrentStreams = Math.max(maxConcurrentStreams, activeStreams);
        const r = Readable.from([Buffer.from(`binary-data-for-${key}`)]);
        r.once('end', () => {
          activeStreams--;
        });
        return r;
      },
      getObjectBuffer: async () => null,
    };

    const svc = new DeliveryService(
      {
        gallery: {
          findUnique: async () => ({
            id: 'gal-zip-1',
            sessionId: 'S-ZIP',
            token: '8888-abcdef1234567890abcdef12',
            expiresAt: future,
          }),
          update: async () => ({}),
        },
      } as any,
      storageMock as any
    );

    const { archive, zipFileName, totalFiles } = await svc.streamGalleryZip('S-ZIP', '8888-abcdef1234567890abcdef12');
    expect(totalFiles).toBe(2);
    expect(zipFileName).toMatch(/^Minja_Foto_.*\.zip$/);

    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      archive.on('data', (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      archive.on('end', () => resolve());
      archive.on('error', reject);
    });

    const zipBuffer = Buffer.concat(chunks);
    // ZIP magic bytes: PK\x03\x04
    expect(zipBuffer.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(maxConcurrentStreams).toBe(1);
  });

  it('5. GET /api/public/gallery/:id/download/:fileName mengirim header RFC 6266 UTF-8', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      gallery: {
        findUnique: async () => ({
          id: 'gal-dl-1',
          sessionId: 'S-DL-1',
          token: '2468-abcdef1234567890abcdef12',
          expiresAt: future,
        }),
      },
    } as any);

    await app.register(deliveryRoutes);

    // Stub StorageService prototype getObjectStream hanya untuk request ini
    const origGetStream = StorageService.prototype.getObjectStream;
    StorageService.prototype.getObjectStream = async (key: string) => {
      if (key === 'S-DL-1/raw/foto studio.jpg') {
        return Readable.from([Buffer.from('fake-jpeg-bytes')]);
      }
      return null;
    };

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/public/gallery/S-DL-1/download/foto%20studio.jpg?token=2468-abcdef1234567890abcdef12&key=raw%2Ffoto%20studio.jpg',
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['content-disposition']).toContain('filename="foto studio.jpg"');
      expect(res.headers['content-disposition']).toContain("filename*=UTF-8''foto%20studio.jpg");
    } finally {
      StorageService.prototype.getObjectStream = origGetStream;
      await app.close();
    }
  });
});
