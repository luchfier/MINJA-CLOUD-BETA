// tests/cloud-audit-deletion.test.ts
// Verifikasi integritas penghapusan Partner & Booth (Kiosk) + revokasi sesi JWT aktif (100% Offline)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach } from 'vitest';
import Fastify from 'fastify';
import { reloadEnv } from '../src/config/env.js';
import { signCustomToken } from '../src/utils/auth.util.js';
import { globalErrorHandler } from '../src/middleware/error.middleware.js';
import {
  requirePartnerAuth,
  requireOperatorAuth,
  invalidatePartnerAuthCache,
  invalidateOperatorAuthCache,
} from '../src/middleware/auth.middleware.js';
import { PartnerService } from '../src/services/partner.service.js';
import { KioskService } from '../src/services/kiosk.service.js';
import { persistBrandingFile } from '../src/services/settings.service.js';
import { queueRemoteCommand, popRemoteCommands } from '../src/utils/remoteCommandQueue.util.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BRANDING_DIR = path.resolve(__dirname, '../storage/branding');

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
reloadEnv();

const SAMPLE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Deletion Cascade, Privilege Isolation & Live Auth Hardening', () => {
  const createdFiles: string[] = [];

  afterEach(async () => {
    for (const rel of createdFiles.splice(0, createdFiles.length)) {
      const target = path.join(BRANDING_DIR, path.basename(rel));
      if (fs.existsSync(target)) {
        await fs.promises.unlink(target).catch(() => {});
      }
    }
  });

  it('1. PartnerService.deletePartner memutus FK AccessCode sebelum hapus operator, menjaga PASS USED, menghapus logo & menulis AuditLog', async () => {
    const logoRel = await persistBrandingFile(SAMPLE_PNG, 'receipt_logo');
    expect(logoRel).toBeTruthy();
    createdFiles.push(logoRel!);
    const physicalLogo = path.join(BRANDING_DIR, path.basename(logoRel!));
    expect(fs.existsSync(physicalLogo)).toBe(true);

    const opsOrder: string[] = [];
    let auditPayload: any = null;

    const txMock = {
      kiosk: {
        updateMany: async () => {
          opsOrder.push('kiosk.updateMany');
          return { count: 2 };
        },
      },
      accessCode: {
        deleteMany: async () => {
          opsOrder.push('accessCode.deleteMany');
          return { count: 1 };
        },
        updateMany: async ({ data }: any) => {
          opsOrder.push('accessCode.updateMany');
          expect(data).toEqual({ operatorId: null, partnerId: null });
          return { count: 3 };
        },
      },
      voucher: {
        deleteMany: async () => {
          opsOrder.push('voucher.deleteMany');
          return { count: 2 };
        },
      },
      operator: {
        deleteMany: async () => {
          opsOrder.push('operator.deleteMany');
          return { count: 2 };
        },
      },
      partner: {
        delete: async () => {
          opsOrder.push('partner.delete');
          return { id: 'p-del-1' };
        },
      },
    };

    const prismaMock = {
      partner: {
        findUnique: async () => ({
          id: 'p-del-1',
          name: 'Mitra Uji Hapus',
          email: 'mitra@example.com',
          receiptConfig: { logoUrl: logoRel },
        }),
      },
      admin: { findUnique: async () => ({ id: 'admin-1' }) },
      auditLog: {
        create: async ({ data }: any) => {
          auditPayload = data;
          return data;
        },
      },
      $transaction: async (fn: any) => fn(txMock),
    };

    const svc = new PartnerService(prismaMock as any);
    const res = await svc.deletePartner('p-del-1', { adminId: 'admin-1', ipAddress: '127.0.0.1' });

    expect(res.success).toBe(true);
    expect(opsOrder.indexOf('accessCode.deleteMany')).toBeLessThan(opsOrder.indexOf('operator.deleteMany'));
    expect(opsOrder.indexOf('accessCode.updateMany')).toBeLessThan(opsOrder.indexOf('operator.deleteMany'));
    expect(opsOrder.indexOf('operator.deleteMany')).toBeLessThan(opsOrder.indexOf('partner.delete'));
    expect(fs.existsSync(physicalLogo)).toBe(false);
    expect(auditPayload?.action).toBe('PARTNER_DELETED');
    expect(auditPayload?.details?.detachedKiosksCount).toBe(2);
    expect(auditPayload?.details?.deletedUnusedPassCount).toBe(1);
  });

  it('2. KioskService.deleteKiosk menonaktifkan Operator & Voucher khusus booth, revoke PASS aktif, bersihkan antrean RAM & catat AuditLog', async () => {
    KioskService.queuePrintCommand('k-del-1', {
      id: 'pr-1',
      sessionId: 'S-1',
      copies: 1,
      reason: 'test',
      requestedBy: 'op1',
      createdAt: new Date().toISOString(),
    });
    queueRemoteCommand('k-del-1', {
      id: 'rc-1',
      type: 'RESET_SESSION',
      reason: 'test',
      requestedBy: 'owner',
      createdAt: new Date().toISOString(),
    });

    const recordedUpdates: Record<string, any> = {};
    let auditPayload: any = null;

    const txMock = {
      session: {
        updateMany: async ({ data }: any) => {
          recordedUpdates.session = data;
          return { count: 4 };
        },
      },
      accessCode: {
        updateMany: async ({ where, data }: any) => {
          if (where.status) {
            recordedUpdates.accessCodeRevoke = data;
          } else {
            recordedUpdates.accessCodeDetach = data;
          }
          return { count: 1 };
        },
      },
      operator: {
        updateMany: async ({ data }: any) => {
          recordedUpdates.operator = data;
          return { count: 1 };
        },
      },
      voucher: {
        updateMany: async ({ data }: any) => {
          recordedUpdates.voucher = data;
          return { count: 1 };
        },
      },
      kiosk: {
        delete: async () => {
          recordedUpdates.kioskDeleted = true;
          return { id: 'k-del-1' };
        },
      },
    };

    const svc = new KioskService({
      kiosk: {
        findUnique: async ({ where }: any) =>
          where.id === 'k-del-1'
            ? { id: 'k-del-1', code: 'MJA-DEL', name: 'Booth Uji', partnerId: 'p1' }
            : null,
      },
      admin: { findUnique: async () => ({ id: 'admin-1' }) },
      auditLog: {
        create: async ({ data }: any) => {
          auditPayload = data;
          return data;
        },
      },
      $transaction: async (fn: any) => fn(txMock),
    } as any);

    await expect(svc.deleteKiosk('missing-kiosk')).rejects.toMatchObject({ statusCode: 404 });

    const res = await svc.deleteKiosk('k-del-1', { adminId: 'admin-1', ipAddress: '127.0.0.1' });
    expect(res.success).toBe(true);
    expect(recordedUpdates.session).toEqual({ kioskId: null });
    expect(recordedUpdates.accessCodeRevoke).toEqual({ status: 'REVOKED', kioskId: null });
    expect(recordedUpdates.accessCodeDetach).toEqual({ kioskId: null });
    expect(recordedUpdates.operator).toEqual({ isActive: false, kioskId: null });
    expect(recordedUpdates.voucher).toEqual({ isActive: false, kioskId: null });
    expect(recordedUpdates.kioskDeleted).toBe(true);
    expect(KioskService.popPrintCommands('k-del-1')).toEqual([]);
    expect(popRemoteCommands('k-del-1')).toEqual([]);
    expect(auditPayload?.action).toBe('KIOSK_DELETED');
    expect(auditPayload?.details?.code).toBe('MJA-DEL');
  });

  it('3. requirePartnerAuth & requireOperatorAuth langsung menolak (401) JWT milik Partner/Operator yang dihapus atau dinonaktifkan', async () => {
    const state = {
      partnerActive: true,
      partnerExists: true,
      operatorActive: true,
      operatorExists: true,
      operatorKioskId: 'k-live' as string | null,
    };

    const app = Fastify();
    app.setErrorHandler(globalErrorHandler);
    app.decorate('prisma', {
      partner: {
        findUnique: async () =>
          state.partnerExists ? { id: 'p-live', isActive: state.partnerActive } : null,
      },
      operator: {
        findUnique: async () =>
          state.operatorExists
            ? {
                id: 'op-live',
                isActive: state.operatorActive,
                kioskId: state.operatorKioskId,
                partner: state.partnerExists ? { isActive: state.partnerActive } : null,
              }
            : null,
      },
    } as any);

    app.get('/partner-check', { preHandler: [requirePartnerAuth] }, async (req) => ({
      partnerId: req.partnerId,
    }));
    app.get('/operator-check', { preHandler: [requireOperatorAuth] }, async (req) => ({
      operatorId: req.operatorId,
      kioskId: req.kioskId,
    }));

    const partnerJwt = signCustomToken({ sub: 'p-live', role: 'partner', partnerId: 'p-live' }).token;
    const operatorJwt = signCustomToken({ sub: 'op-live', role: 'operator', kioskId: 'k-stale' }).token;

    const okPartner = await app.inject({
      method: 'GET',
      url: '/partner-check',
      headers: { authorization: `Bearer ${partnerJwt}` },
    });
    expect(okPartner.statusCode).toBe(200);

    const okOperator = await app.inject({
      method: 'GET',
      url: '/operator-check',
      headers: { authorization: `Bearer ${operatorJwt}` },
    });
    expect(okOperator.statusCode).toBe(200);
    expect(JSON.parse(okOperator.body).kioskId).toBe('k-live');

    // Nonaktifkan operator (mis. booth-nya dihapus) & invalidasi cache auth -> langsung 401
    state.operatorActive = false;
    invalidateOperatorAuthCache('op-live');
    const deniedInactiveOp = await app.inject({
      method: 'GET',
      url: '/operator-check',
      headers: { authorization: `Bearer ${operatorJwt}` },
    });
    expect(deniedInactiveOp.statusCode).toBe(401);

    // Pulihkan operator, namun partner dihapus & invalidasi cache auth -> langsung 401
    state.operatorActive = true;
    state.partnerExists = false;
    invalidatePartnerAuthCache('p-live');
    invalidateOperatorAuthCache('op-live');
    const deniedDeletedPartner = await app.inject({
      method: 'GET',
      url: '/partner-check',
      headers: { authorization: `Bearer ${partnerJwt}` },
    });
    expect(deniedDeletedPartner.statusCode).toBe(401);

    await app.close();
  });
});

