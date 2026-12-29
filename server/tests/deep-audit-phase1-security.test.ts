// server/tests/deep-audit-phase1-security.test.ts
// 100% Offline Regression Tests — Audit Lanjutan Fase 1 (Keamanan Kritis & Isolasi Multi-Tenant)

import { describe, it, expect, beforeEach } from 'vitest';
import { PartnerService } from '../src/services/partner.service.js';
import { OperatorService } from '../src/services/operator.service.js';
import { AccessCodeService } from '../src/services/accessCode.service.js';
import { DokuService, signSnapSymmetric, formatSnapWibTimestamp } from '../src/services/doku.service.js';
import { DeliveryService } from '../src/services/delivery.service.js';
import { sanitizeJsonPayload } from '../src/services/settings.service.js';
import { SettingsService } from '../src/services/settings.service.js';
import { reloadEnv } from '../src/config/env.js';

describe('Deep Audit Fase 1 — Keamanan Kritis & Isolasi Multi-Tenant (Offline)', () => {
  beforeEach(() => {
    process.env['JWT_SECRET'] = 'test-secret-key-that-is-at-least-32-chars-long';
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/minja_test';
    process.env['DOKU_CLIENT_ID'] = 'BRN-TEST-001';
    process.env['DOKU_SECRET_KEY'] = 'SK-TEST-SECRET-KEY-PHASE1';
    process.env['DOKU_MERCHANT_ID'] = 'MCH-TEST-001';
    process.env['DOKU_PRIVATE_KEY'] = '-----BEGIN PRIVATE KEY-----\nDUMMY\n-----END PRIVATE KEY-----';
    process.env['DOKU_IS_PRODUCTION'] = 'false';
    reloadEnv();
    DokuService.clearCachesForTesting();
    DeliveryService.clearSecurityCachesForTesting();
    SettingsService.clearCache();
  });

  it('D-K1: Menolak cross-tenant logoUrl poisoning, skema berbahaya, & membersihkan nested Base64', async () => {
    const mockPrisma = {
      partner: {
        findUnique: async () => ({
          id: 'partner-a',
          name: 'Mitra A',
          email: 'a@minja.my.id',
          receiptConfig: { logoUrl: '/storage/branding/receipt_logo_partner-a_123.png' },
        }),
        update: async ({ data }: any) => ({
          id: 'partner-a',
          name: 'Mitra A',
          email: 'a@minja.my.id',
          revenueSharePct: 70,
          isActive: true,
          ...data,
        }),
      },
    } as any;

    const svc = new PartnerService(mockPrisma);

    // 1. Cegah poisoning logo milik Owner / Partner B
    await expect(
      svc.updatePartner('partner-a', {
        receiptConfig: { logoUrl: '/storage/branding/logo_owner_global.png' },
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      svc.updatePartner('partner-a', {
        receiptConfig: { logoUrl: '/storage/branding/receipt_logo_partner-b_999.png' },
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // 2. Cegah skema javascript:
    await expect(
      svc.updatePartner('partner-a', {
        receiptConfig: { logoUrl: 'javascript:alert(1)' },
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // 3. Sanitasi rekursif membersihkan nested Base64 & prototype pollution
    const cleaned = sanitizeJsonPayload({
      nested: { blob: 'data:image/png;base64,iVBORw0KGgo=', js: 'javascript:evil()', ok: 'hello' },
      __proto__: { polluted: true },
    } as any);
    expect((cleaned as any).nested.blob).toBeUndefined();
    expect((cleaned as any).nested.js).toBeUndefined();
    expect((cleaned as any).nested.ok).toBe('hello');
    expect(({} as any).polluted).toBeUndefined();
  });

  it('D-K2: updatePartnerKiosk tidak mengembalikan apiKey, hardwareId, atau ipAddress', async () => {
    let capturedSelect: any = null;
    const mockPrisma = {
      kiosk: {
        findFirst: async () => ({ id: 'k-1', code: 'MJA-01', partnerId: 'p-1', apiKey: 'mja_secret_key' }),
        update: async (args: any) => {
          capturedSelect = args.select;
          return {
            id: 'k-1',
            code: 'MJA-01',
            name: 'Booth Baru',
            location: 'Mall Baru',
          };
        },
      },
    } as any;

    const svc = new PartnerService(mockPrisma);
    const updated = await svc.updatePartnerKiosk('p-1', 'k-1', { name: 'Booth Baru' });

    expect(capturedSelect).toBeTruthy();
    expect(capturedSelect.apiKey).toBeUndefined();
    expect(capturedSelect.hardwareId).toBeUndefined();
    expect(capturedSelect.ipAddress).toBeUndefined();
    expect((updated as any).apiKey).toBeUndefined();
  });

  it('E-K1 + D-T1: assignKiosk menonaktifkan operator lama & membatalkan PASS lama, dan OperatorService memblokir booth lintas mitra', async () => {
    let operatorDetached = false;
    let passRevoked = false;

    const txMock = {
      operator: {
        updateMany: async (args: any) => {
          expect(args.where.kioskId).toBe('k-move');
          expect(args.data).toEqual({ kioskId: null, isActive: false });
          operatorDetached = true;
          return { count: 1 };
        },
      },
      accessCode: {
        updateMany: async (args: any) => {
          expect(args.where.kioskId).toBe('k-move');
          expect(args.data).toEqual({ status: 'REVOKED', kioskId: null });
          passRevoked = true;
          return { count: 2 };
        },
      },
      kiosk: {
        update: async () => ({
          id: 'k-move',
          code: 'MJA-09',
          name: 'Booth Pindah',
          partnerId: 'partner-b',
          partner: { id: 'partner-b', name: 'Mitra B', email: 'b@minja.my.id' },
        }),
      },
    };

    const partnerPrisma = {
      kiosk: {
        findUnique: async () => ({ id: 'k-move', code: 'MJA-09', partnerId: 'partner-a', apiKey: 'k-api' }),
      },
      partner: {
        findUnique: async ({ where }: any) => (where.id === 'partner-b' ? { id: 'partner-b' } : null),
      },
      $transaction: async (cb: any) => cb(txMock),
    } as any;

    const partnerSvc = new PartnerService(partnerPrisma);
    await expect(partnerSvc.assignKiosk('k-move', 'partner-missing')).rejects.toMatchObject({ statusCode: 404 });

    const assigned = await partnerSvc.assignKiosk('k-move', 'partner-b');
    expect(assigned.partnerId).toBe('partner-b');
    expect(operatorDetached).toBe(true);
    expect(passRevoked).toBe(true);

    // Operator lama milik partner-a yang masih punya kioskId = k-move (sekarang milik partner-b) wajib ditolak 403
    const opPrisma = {
      operator: {
        findUnique: async () => ({
          id: 'op-old',
          name: 'Kasir A',
          username: 'kasira',
          partnerId: 'partner-a',
          kioskId: 'k-move',
          kiosk: { id: 'k-move', code: 'MJA-09', partnerId: 'partner-b', lastHeartbeat: new Date() },
        }),
      },
    } as any;
    const opSvc = new OperatorService(opPrisma);
    await expect(opSvc.getKioskStatus('op-old')).rejects.toMatchObject({ statusCode: 403 });
    await expect(opSvc.getRecentSessions('op-old')).rejects.toMatchObject({ statusCode: 403 });
    await expect(opSvc.updateOperatorPaper('op-old', 100)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('D-T1 + D-T3: getPartnerPasses tidak mencakup klausul kiosk.partnerId dan createAccessCode menolak paket lintas mitra / nonaktif', async () => {
    let capturedWhere: any = null;
    const partnerPrisma = {
      accessCode: {
        findMany: async (args: any) => {
          capturedWhere = args.where;
          return [];
        },
      },
    } as any;
    const partnerSvc = new PartnerService(partnerPrisma);
    await partnerSvc.getPartnerPasses('partner-a');
    expect(capturedWhere.OR).toEqual([{ partnerId: 'partner-a' }, { operator: { partnerId: 'partner-a' } }]);

    const acPrisma = {
      package: {
        findUnique: async ({ where }: any) => {
          if (where.id === 'pkg-missing') return null;
          if (where.id === 'pkg-inactive') return { id: 'pkg-inactive', name: 'Old', price: 25000, isActive: false, partnerId: 'partner-a' };
          if (where.id === 'pkg-other') return { id: 'pkg-other', name: 'Secret B', price: 50000, isActive: true, partnerId: 'partner-b' };
          return null;
        },
      },
    } as any;
    const acSvc = new AccessCodeService(acPrisma);
    await expect(acSvc.createAccessCode({ packageId: 'pkg-missing', partnerId: 'partner-a' })).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(acSvc.createAccessCode({ packageId: 'pkg-inactive', partnerId: 'partner-a' })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(acSvc.createAccessCode({ packageId: 'pkg-other', partnerId: 'partner-a' })).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('C-T4 + C-T5: DokuService menolak charge lintas-kiosk dan mengembalikan HTTP 503 bila write settlement DB gagal', async () => {
    const mockPrisma = {
      payment: {
        findUnique: async ({ where }: any) => {
          if (where.orderId === 'ORD-OWNED-K1') {
            return { transactionStatus: 'pending', grossAmount: 35000, session: { kioskId: 'kiosk-1' } };
          }
          if (where.orderId === 'ORD-WH-DBERR') {
            return { id: 'pay-1', transactionStatus: 'pending', grossAmount: 35000, session: { kioskId: 'kiosk-1' } };
          }
          return null;
        },
        update: async () => {
          throw new Error('ECONNRESET: Supabase temporary blip');
        },
      },
      session: {
        findUnique: async ({ where }: any) =>
          where.id === 'SES-K1' ? { id: 'SES-K1', kioskId: 'kiosk-1' } : null,
      },
    } as any;

    const doku = new DokuService(mockPrisma);

    // 1. Kiosk-2 mencoba membajak orderId / sessionId milik kiosk-1 -> 403
    await expect(
      doku.createQrisCharge({
        orderId: 'ORD-OWNED-K1',
        grossAmount: 35000,
        kioskId: 'kiosk-2',
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      doku.createQrisCharge({
        orderId: 'ORD-NEW-K2',
        sessionId: 'SES-K1',
        grossAmount: 35000,
        kioskId: 'kiosk-2',
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    // 2. Webhook settlement saat DB update gagal -> wajib 503 agar DOKU melakukan retry
    const bodyObj = {
      originalPartnerReferenceNo: 'ORD-WH-DBERR',
      originalReferenceNo: 'REF-DOKU-999',
      latestTransactionStatus: '00',
      amount: { value: '35000.00', currency: 'IDR' },
    };
    const rawBody = JSON.stringify(bodyObj);
    const ts = formatSnapWibTimestamp();
    const sig = signSnapSymmetric({
      method: 'POST',
      endpointPath: '/api/payments/doku/webhook',
      accessToken: '',
      body: rawBody,
      timestamp: ts,
      secretKey: 'SK-TEST-SECRET-KEY-PHASE1',
    });

    const whRes = await doku.handleWebhookNotification({
      method: 'POST',
      endpointPath: '/api/payments/doku/webhook',
      rawBody,
      body: bodyObj,
      headers: {
        'x-signature': sig,
        'x-timestamp': ts,
      },
    });
    expect(whRes.httpStatus).toBe(503);
    expect(whRes.processed).toBe(false);
    // Cache juga wajib mengisi kioskId dari DB untuk mencegah cross-kiosk read
    expect(DokuService.getCachedOrder('ORD-WH-DBERR')?.kioskId).toBe('kiosk-1');
  });

  it('B-K1: Direct gallery endpoints wajib token penuh dan lookupGallery mengunci sesi setelah 8x PIN salah', async () => {
    const future = new Date(Date.now() + 24 * 3600 * 1000);
    const mockPrisma = {
      settings: { findFirst: async () => ({ galleryEnabled: true, studioAddress: 'Studio' }) },
      gallery: {
        findUnique: async () => ({
          id: 'g-1',
          sessionId: 'MJA-20261230-0099',
          token: '8821-abcdef0123456789abcdef01',
          expiresAt: future,
          createdAt: new Date(Date.now() - 120_000),
          accessCount: 0,
        }),
        findMany: async () => [
          {
            id: 'g-1',
            sessionId: 'MJA-20261230-0099',
            token: '8821-abcdef0123456789abcdef01',
            expiresAt: future,
            createdAt: new Date(Date.now() - 120_000),
          },
        ],
      },
    } as any;

    const svc = new DeliveryService(mockPrisma, { listSessionGalleryItems: async () => [] } as any);

    // 1. Direct verifyGalleryAccess menolak PIN 4-digit saja, tapi menerima full token
    await expect(svc.verifyGalleryAccess('MJA-20261230-0099', '8821')).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      svc.verifyGalleryAccess('MJA-20261230-0099', '8821-abcdef0123456789abcdef01')
    ).resolves.toBeUndefined();

    // 2. lookupGallery mengunci setelah 8 percobaan PIN salah (429)
    for (let i = 0; i < 8; i++) {
      await expect(svc.lookupGallery('0099', `100${i}`)).rejects.toMatchObject({ statusCode: 404 });
    }
    await expect(svc.lookupGallery('0099', '8821')).rejects.toMatchObject({ statusCode: 429 });
  });
});
