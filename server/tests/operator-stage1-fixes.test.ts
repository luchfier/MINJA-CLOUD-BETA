// tests/operator-stage1-fixes.test.ts
// Verifikasi Tahap 1 (/gaskanpertahap Operator Portal):
// 1. Tolak login kasir bila Mitra dinonaktifkan (cegah login-kick loop)
// 2. getKioskStatus evaluasi heartbeat > 4 menit => OFFLINE & jujur null printer/camera
// 3. generateCashPass hormati expiresInMinutes & amount: 0
// 4. getRecentSessions tanpa dummy design_1.jpg & pakai formatSessionCode
// 5. reprintSession bump paper epoch & tidak mengarang URL foto palsu

import { describe, it, expect, beforeEach } from 'vitest';
import { reloadEnv } from '../src/config/env.js';
import { OperatorService } from '../src/services/operator.service.js';
import { KioskService } from '../src/services/kiosk.service.js';
import { extractPaperEpoch } from '../src/utils/kioskConfig.util.js';
import { formatSessionCode } from '../src/utils/session.util.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
reloadEnv();

describe('Operator Stage 1 Audit Fixes (100% Offline)', () => {
  beforeEach(() => {
    reloadEnv();
  });

  it('1. operatorLogin menolak kasir dengan 403 bila Mitra dinonaktifkan (isActive=false)', async () => {
    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          name: 'Kasir Uji',
          username: 'kasir1',
          pinHash: 'dummy-hash',
          isActive: true,
          partnerId: 'p-1',
          kioskId: 'k-1',
          failedAttempts: 0,
          lockedUntil: null,
          kiosk: null,
          partner: {
            id: 'p-1',
            name: 'Mitra Nonaktif',
            isActive: false,
            receiptHeader: null,
            receiptFooter: null,
          },
        }),
      },
    } as any);

    await expect(svc.operatorLogin('kasir1', '123456')).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });

  it('2. getKioskStatus mendeteksi OFFLINE saat heartbeat > 4 menit & tidak memalsukan READY', async () => {
    const staleHeartbeat = new Date(Date.now() - 10 * 60 * 1000);
    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          partnerId: 'p-1',
          kioskId: 'k-1',
          kiosk: {
            id: 'k-1',
            code: 'BTH-01',
            name: 'Booth Mall',
            location: 'Lt. 1',
            status: 'ONLINE',
            lastHeartbeat: staleHeartbeat,
            paperRemaining: 120,
            paperRollCapacity: 400,
            disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__'],
            printerStatus: null,
            cameraStatus: null,
            isLocked: false,
            lockReason: null,
          },
          partner: {
            id: 'p-1',
            name: 'Mitra A',
            receiptHeader: 'MINJA',
            receiptFooter: 'Thanks',
            receiptPaperWidth: 80,
          },
        }),
      },
    } as any);

    const status = await svc.getKioskStatus('op-1');
    expect(status.status).toBe('OFFLINE');
    expect(status.lastHeartbeat).toBe(staleHeartbeat.toISOString());
    expect(status.printerStatus).toBeNull();
    expect(status.cameraStatus).toBeNull();
  });

  it('3. generateCashPass menghormati expiresInMinutes dan nominal 0 (komplimen)', async () => {
    let capturedCreateData: any = null;
    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          name: 'Kasir A',
          partnerId: 'p-1',
          kioskId: 'k-1',
          kiosk: { id: 'k-1' },
        }),
      },
      accessCode: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          capturedCreateData = data;
          return {
            id: 'ac-1',
            ...data,
            createdAt: new Date(),
            package: null,
          };
        },
      },
    } as any);

    const before = Date.now();
    const created = await svc.generateCashPass('op-1', {
      type: 'EXTRA_PRINT',
      extraPrints: 2,
      amount: 0,
      expiresInMinutes: 60,
      customerNote: 'Komplimen',
    });

    expect(created.amount).toBe(0);
    expect(capturedCreateData.amount).toBe(0);
    const diffMinutes = Math.round((new Date(capturedCreateData.expiresAt).getTime() - before) / 60000);
    expect(diffMinutes).toBeGreaterThanOrEqual(59);
    expect(diffMinutes).toBeLessThanOrEqual(61);
  });

  it('4. getRecentSessions tidak mengarang URL design_1.jpg dan memakai formatSessionCode', async () => {
    const createdAt = new Date();
    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          partnerId: 'p-1',
          kioskId: 'k-1',
        }),
      },
      session: {
        findMany: async () => [
          {
            id: 'cuid_session_abcdef1234',
            totalPrice: 35000,
            basePrice: 35000,
            totalPrints: 2,
            photosPrinted: 2,
            createdAt,
            package: { id: 'pkg-1', name: 'Paket Basic' },
            payments: [],
            accessCode: { id: 'ac-1', code: 'PASS-2233', customerNote: 'Meja 5' },
            photos: [],
          },
        ],
      },
    } as any);

    const sessions = await svc.getRecentSessions('op-1', 10);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].printPreviewUrl).toBeNull();
    expect(sessions[0].finalPhotoUrl).toBeNull();
    expect(sessions[0].sessionCode).toBe(formatSessionCode('cuid_session_abcdef1234'));
  });

  it('5. reprintSession memperbarui paper epoch dan tidak mengarang layoutImageUrl palsu', async () => {
    let updatedKioskData: any = null;
    const oldEpochToken = '__CFG:PAPER_EPOCH:1000__';

    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({
          id: 'op-1',
          name: 'Kasir Reprint',
          partnerId: 'p-1',
          kioskId: 'k-reprint-1',
        }),
      },
      session: {
        findFirst: async () => ({
          id: 'sess-reprint-1',
          kioskId: 'k-reprint-1',
          photos: [],
        }),
      },
      kiosk: {
        findUnique: async () => ({
          id: 'k-reprint-1',
          paperRemaining: 100,
          disabledPackageIds: ['__CFG:PAPER_TRACKING_ON__', oldEpochToken],
        }),
        update: async ({ data }: any) => {
          updatedKioskData = data;
          return { id: 'k-reprint-1', ...data };
        },
      },
    } as any);

    await svc.reprintSession('op-1', 'sess-reprint-1', 3, 'Kertas macet');

    const queued = KioskService.popPrintCommands('k-reprint-1');
    expect(queued).toHaveLength(1);
    expect(queued[0].copies).toBe(3);
    expect(queued[0].layoutImageUrl).toBeUndefined();

    expect(updatedKioskData).not.toBeNull();
    expect(updatedKioskData.paperRemaining).toBe(97);
    const newEpoch = extractPaperEpoch(updatedKioskData.disabledPackageIds);
    expect(newEpoch).toBeTruthy();
    expect(newEpoch).not.toBe('1000');
  });
});

