// tests/operator-stage2-features.test.ts
// Verifikasi Tahap 2 (/gaskanpertahap Operator Portal):
// 1. revokeOperatorPass membatalkan PASS ACTIVE milik sendiri, menulis AuditLog, & tolak PASS USED/EXPIRED
// 2. getOperatorShiftSummary menghitung revokedPasses & revokedAmount secara terpisah dari totalCashAmount
// 3. getRecentSessions menyertakan galleryUrl, galleryToken, & customerEmail
// 4. resendSessionEmail jujur terhadap res.sent & memverifikasi kepemilikan booth/partner

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { reloadEnv } from '../src/config/env.js';
import { OperatorService } from '../src/services/operator.service.js';

process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth';
process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
process.env['NODE_ENV'] = 'test';
process.env['RESEND_API_KEY'] = '';
process.env['GALLERY_BASE_URL'] = 'https://gallery.minja.my.id';
reloadEnv();

describe('Operator Stage 2 Features (100% Offline)', () => {
  beforeEach(() => {
    process.env['RESEND_API_KEY'] = '';
    reloadEnv();
  });

  it('1. revokeOperatorPass membatalkan PASS ACTIVE + menulis AuditLog & menolak PASS USED', async () => {
    let auditPayload: any = null;
    let updatedPass: any = null;
    const future = new Date(Date.now() + 60 * 60 * 1000);

    const svc = new OperatorService({
      operator: {
        findUnique: async () => ({ id: 'op-1', name: 'Kasir A', username: 'kasira' }),
      },
      accessCode: {
        findFirst: async ({ where }: any) => {
          if (where.id === 'pass-active') {
            return {
              id: 'pass-active',
              code: 'PASS-7788',
              amount: 35000,
              status: 'ACTIVE',
              customerNote: 'Meja 2',
              expiresAt: future,
            };
          }
          if (where.id === 'pass-used') {
            return {
              id: 'pass-used',
              code: 'PASS-9900',
              amount: 35000,
              status: 'USED',
              customerNote: null,
              expiresAt: future,
            };
          }
          return null;
        },
        updateMany: async ({ where, data }: any) => {
          if (where.id === 'pass-active' && where.status === 'ACTIVE') {
            updatedPass = data;
            return { count: 1 };
          }
          return { count: 0 };
        },
      },
      auditLog: {
        create: async ({ data }: any) => {
          auditPayload = data;
          return { id: 'aud-1', ...data };
        },
      },
    } as any);

    const res = await svc.revokeOperatorPass('op-1', 'pass-active', 'Salah input nominal', '127.0.0.1');
    expect(res.status).toBe('REVOKED');
    expect(updatedPass.status).toBe('REVOKED');
    expect(updatedPass.customerNote).toContain('[BATAL: Salah input nominal]');
    expect(auditPayload?.action).toBe('OPERATOR_REVOKE_PASS');
    expect(auditPayload?.details?.code).toBe('PASS-7788');

    await expect(
      svc.revokeOperatorPass('op-1', 'pass-used', 'Coba batal yang sudah dipakai')
    ).rejects.toMatchObject({ statusCode: 400, code: 'CONFLICT' });
  });

  it('2. getOperatorShiftSummary memisahkan revokedPasses & revokedAmount dari totalCashAmount', async () => {
    const future = new Date(Date.now() + 3600 * 1000);
    const svc = new OperatorService({
      operator: { findUnique: async () => ({ id: 'op-1' }) },
      accessCode: {
        findMany: async () => [
          { status: 'USED', amount: 35000, type: 'SESSION', extraPrints: 0, expiresAt: future },
          { status: 'ACTIVE', amount: 15000, type: 'EXTRA_PRINT', extraPrints: 1, expiresAt: future },
          { status: 'REVOKED', amount: 50000, type: 'SESSION', extraPrints: 0, expiresAt: future },
        ],
      },
    } as any);

    const summary = await svc.getOperatorShiftSummary('op-1');
    expect(summary.totalCashAmount).toBe(50000);
    expect(summary.totalPasses).toBe(2);
    expect(summary.revokedPasses).toBe(1);
    expect(summary.revokedAmount).toBe(50000);
  });

  it('3. getRecentSessions menyertakan galleryUrl, galleryToken, & customerEmail', async () => {
    const now = new Date();
    const svc = new OperatorService({
      operator: { findUnique: async () => ({ id: 'op-1', partnerId: 'p-1', kioskId: 'k-1' }) },
      session: {
        findMany: async () => [
          {
            id: 'sess-gal-1',
            totalPrice: 35000,
            basePrice: 35000,
            totalPrints: 2,
            photosPrinted: 2,
            createdAt: now,
            kiosk: { id: 'k-1', code: 'MJA-01', name: 'Booth 1' },
            package: { id: 'pkg-1', name: 'Basic' },
            payments: [],
            accessCode: { id: 'ac-1', code: 'PASS-1122', customerNote: 'Budi' },
            photos: [{ id: 'ph-1', storageUrl: 'https://tampung.minja.my.id/s1/design_1.jpg' }],
            gallery: { token: 'tok-xyz', expiresAt: new Date(now.getTime() + 48 * 3600 * 1000) },
            deliveryJobs: [{ channel: 'email', email: 'budi@example.com', status: 'SENT' }],
          },
        ],
      },
    } as any);

    const sessions = await svc.getRecentSessions('op-1', 20);
    expect(sessions[0].galleryToken).toBe('tok-xyz');
    expect(sessions[0].galleryUrl).toBe('https://gallery.minja.my.id/s/sess-gal-1?token=tok-xyz');
    expect(sessions[0].customerEmail).toBe('budi@example.com');
  });

  it('4. resendSessionEmail melempar 502 jika provider email gagal dan sukses + AuditLog jika terkirim', async () => {
    let auditRecorded: any = null;
    const svc = new OperatorService({
      operator: { findUnique: async () => ({ id: 'op-1', name: 'Kasir A', username: 'kasira', partnerId: 'p-1', kioskId: 'k-1' }) },
      session: {
        findFirst: async () => ({
          id: 'sess-mail-1',
          kiosk: { name: 'Booth Mall' },
          gallery: { token: 'tok-abc' },
          deliveryJobs: [{ channel: 'email', email: 'pelanggan@example.com' }],
        }),
      },
      auditLog: {
        create: async ({ data }: any) => {
          auditRecorded = data;
          return { id: 'aud-2', ...data };
        },
      },
    } as any);

    // Gagal saat emailService.sendGalleryNotification mengembalikan sent: false
    vi.spyOn((svc as any).emailService, 'sendGalleryNotification').mockResolvedValueOnce({ sent: false });
    await expect(svc.resendSessionEmail('op-1', 'sess-mail-1')).rejects.toMatchObject({
      statusCode: 502,
      code: 'EMAIL_DELIVERY_FAILED',
    });

    // Sukses saat emailService mengembalikan sent: true
    vi.spyOn((svc as any).emailService, 'sendGalleryNotification').mockResolvedValueOnce({ sent: true });
    const ok = await svc.resendSessionEmail('op-1', 'sess-mail-1', 'baru@example.com', '127.0.0.1');
    expect(ok.sent).toBe(true);
    expect(ok.recipientEmail).toBe('baru@example.com');
    expect(auditRecorded?.action).toBe('OPERATOR_RESEND_EMAIL');
  });
});

