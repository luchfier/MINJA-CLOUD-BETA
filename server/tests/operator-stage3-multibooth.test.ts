// tests/operator-stage3-multibooth.test.ts
// Verifikasi Tahap 3 (/gaskanpertahap Operator Portal):
// 1. Multi-booth operator (kioskId=null) mendapat availableKiosks + canSwitchBooth & dapat berpindah booth
// 2. Multi-booth operator ditolak (403) jika mencoba memilih booth milik mitra lain
// 3. Single-booth operator (kioskId terikat) selalu terkunci di booth-nya (canSwitchBooth=false)

import { describe, it, expect, beforeEach } from 'vitest';
import { reloadEnv } from '../src/config/env.js';
import { OperatorService } from '../src/services/operator.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
reloadEnv();

describe('Operator Stage 3 Multi-Booth & Telemetry (100% Offline)', () => {
  beforeEach(() => {
    reloadEnv();
  });

  const makeKiosk = (id: string, code: string, name: string, fresh: boolean) => ({
    id,
    code,
    name,
    location: `Lokasi ${code}`,
    status: 'ONLINE',
    lastHeartbeat: fresh ? new Date() : new Date(Date.now() - 20 * 60 * 1000),
    paperRemaining: 250,
    paperRollCapacity: 400,
    disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
    printerStatus: 'Ready',
    cameraStatus: 'Connected',
    isLocked: false,
    lockReason: null,
  });

  it('1. Operator multi-booth (kioskId=null) bisa memilih booth ke-2 & melihat daftar availableKiosks', async () => {
    const k1 = makeKiosk('k-1', 'BTH-01', 'Booth Utara', true);
    const k2 = makeKiosk('k-2', 'BTH-02', 'Booth Selatan', false);

    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-multi',
          partnerId: 'p-1',
          kioskId: null,
          kiosk: null,
          partner: { id: 'p-1', name: 'Mitra 1', receiptPaperWidth: 58 },
        }),
      },
      kiosk: {
        findMany: async () => [k1, k2],
      },
    } as any);

    const status = await svc.getKioskStatus('op-multi', 'k-2');
    expect(status.kioskId).toBe('k-2');
    expect(status.status).toBe('OFFLINE');
    expect(status.canSwitchBooth).toBe(true);
    expect(status.availableKiosks).toHaveLength(2);
    expect(status.availableKiosks[0].status).toBe('ONLINE');
    expect(status.availableKiosks[1].status).toBe('OFFLINE');
  });

  it('2. Operator multi-booth ditolak (403) jika meminta kioskId di luar mitra sendiri', async () => {
    const k1 = makeKiosk('k-1', 'BTH-01', 'Booth Utara', true);

    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-multi',
          name: 'Kasir Multi',
          partnerId: 'p-1',
          kioskId: null,
          kiosk: null,
          partner: { id: 'p-1', name: 'Mitra 1' },
        }),
      },
      kiosk: {
        findMany: async () => [k1],
        findFirst: async () => null,
      },
    } as any);

    await expect(svc.getKioskStatus('op-multi', 'k-alien')).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });

    await expect(
      svc.updateOperatorPaper('op-multi', 300, 'k-alien')
    ).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });

  it('3. Operator single-booth (kioskId terikat) selalu terkunci di booth-nya (canSwitchBooth=false)', async () => {
    const k1 = makeKiosk('k-1', 'BTH-01', 'Booth Khusus', true);

    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-single',
          partnerId: 'p-1',
          kioskId: 'k-1',
          kiosk: k1,
          partner: { id: 'p-1', name: 'Mitra 1', receiptPaperWidth: 80 },
        }),
      },
    } as any);

    const status = await svc.getKioskStatus('op-single', 'k-other');
    expect(status.kioskId).toBe('k-1');
    expect(status.canSwitchBooth).toBe(false);
    expect(status.availableKiosks).toHaveLength(0);
  });
});

