// tests/storage-cleanup-p2.test.ts
// Verifikasi preferredPin/preferredToken sinkronisasi offline & pembersihan galeri 48 jam + R2

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { DeliveryService } from '../src/services/delivery.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';

describe('Minja Cloud P2 Offline Gallery PIN Sync & 48h Cleanup', () => {
  beforeAll(() => {
    loadEnv();
  });
  it('getOrCreateGallery memakai preferredToken valid yang dikirim booth offline', async () => {
    const offlineToken = '4829-0123456789abcdef01234567';
    let savedData: any = null;

    const prismaMock = {
      gallery: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          savedData = data;
          return {
            id: 'gal-offline-1',
            sessionId: data.sessionId,
            token: data.token,
            expiresAt: data.expiresAt,
            accessCount: 0,
          };
        },
      },
      settings: { findFirst: async () => ({ boothName: 'Booth A' }) },
      session: { findUnique: async () => ({ id: 'MJA-20261118-0010' }) },
    };

    const storageMock = {
      isCloudStorageActive: () => false,
    };

    const service = new DeliveryService(prismaMock as any, storageMock as any);
    const res = await service.getOrCreateGallery('MJA-20261118-0010', {
      preferredToken: offlineToken,
    });

    expect(savedData.token).toBe(offlineToken);
    expect(res.token).toBe(offlineToken);
    expect(res.pin).toBe('4829');
  });

  it('cleanupExpiredGalleries menghapus objek R2 & record galeri kedaluwarsa saja', async () => {
    const deletedGalIds: string[] = [];
    const deletedR2Sessions: string[] = [];

    const prismaMock = {
      gallery: {
        findMany: async () => [
          { id: 'gal-exp-1', sessionId: 'MJA-20261115-0001' },
          { id: 'gal-exp-2', sessionId: 'MJA-20261115-0002' },
        ],
        delete: async ({ where }: any) => {
          deletedGalIds.push(where.id);
          return {};
        },
      },
      deliveryJob: {
        updateMany: async () => ({ count: 0 }),
      },
    };

    const storageMock = {
      isCloudStorageActive: () => true,
      deleteSessionObjects: vi.fn(async (sessionId: string) => {
        deletedR2Sessions.push(sessionId);
        return 5;
      }),
    };

    const service = new DeliveryService(prismaMock as any, storageMock as any);
    const report = await service.cleanupExpiredGalleries(25);

    expect(report.expiredCount).toBe(2);
    expect(report.r2DeletedObjects).toBe(10);
    expect(deletedR2Sessions).toEqual(['MJA-20261115-0001', 'MJA-20261115-0002']);
    expect(deletedGalIds).toEqual(['gal-exp-1', 'gal-exp-2']);
  });
});
