import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { reloadEnv } from '../config/env.js';
import { requireBoothAuth, invalidateBoothAuthCache } from '../middleware/auth.middleware.js';

function createMockRequest(apiKey: string, findUniqueMock: ReturnType<typeof vi.fn>) {
  return {
    headers: { 'x-booth-key': apiKey },
    server: {
      prisma: {
        kiosk: {
          findUnique: findUniqueMock,
        },
      },
    },
  } as any;
}

describe('requireBoothAuth in-memory TTL cache (0 egress Supabase saat polling QRIS)', () => {
  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-min-32-characters-long-1234';
    reloadEnv();
  });

  beforeEach(() => {
    invalidateBoothAuthCache();
  });

  it('menghit PostgreSQL hanya 1x untuk request berulang dengan API Key sama', async () => {
    const findUnique = vi.fn().mockResolvedValue({
      id: 'kiosk-1',
      code: 'MJA-01',
      name: 'Booth Mall A',
      partnerId: 'partner-1',
      isLocked: false,
    });

    const req1 = createMockRequest('mja_live_key_001', findUnique);
    const req2 = createMockRequest('mja_live_key_001', findUnique);
    const req3 = createMockRequest('mja_live_key_001', findUnique);

    await requireBoothAuth(req1, {} as any);
    await requireBoothAuth(req2, {} as any);
    await requireBoothAuth(req3, {} as any);

    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(req3.kioskId).toBe('kiosk-1');
    expect(req3.partnerId).toBe('partner-1');
  });

  it('langsung menolak 403 setelah invalidateBoothAuthCache dipanggil saat booth dikunci', async () => {
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'kiosk-2',
        code: 'MJA-02',
        name: 'Booth Mall B',
        partnerId: 'partner-2',
        isLocked: false,
      })
      .mockResolvedValueOnce({
        id: 'kiosk-2',
        code: 'MJA-02',
        name: 'Booth Mall B',
        partnerId: 'partner-2',
        isLocked: true,
      });

    await requireBoothAuth(createMockRequest('mja_live_key_002', findUnique), {} as any);
    expect(findUnique).toHaveBeenCalledTimes(1);

    // Simulasi remote lock -> invalidate instan
    invalidateBoothAuthCache({ kioskId: 'kiosk-2' });

    await expect(
      requireBoothAuth(createMockRequest('mja_live_key_002', findUnique), {} as any)
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('langsung menolak 401 setelah API Key dirotasi atau booth dihapus', async () => {
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'kiosk-3',
        code: 'MJA-03',
        name: 'Booth Mall C',
        partnerId: null,
        isLocked: false,
      })
      .mockResolvedValueOnce(null);

    await requireBoothAuth(createMockRequest('mja_old_key_003', findUnique), {} as any);
    invalidateBoothAuthCache({ apiKey: 'mja_old_key_003' });

    await expect(
      requireBoothAuth(createMockRequest('mja_old_key_003', findUnique), {} as any)
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('tidak menyimpan negative cache untuk API Key tidak terdaftar', async () => {
    const findUnique = vi.fn().mockResolvedValue(null);

    await expect(
      requireBoothAuth(createMockRequest('mja_unknown_key', findUnique), {} as any)
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      requireBoothAuth(createMockRequest('mja_unknown_key', findUnique), {} as any)
    ).rejects.toMatchObject({ statusCode: 401 });

    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});
