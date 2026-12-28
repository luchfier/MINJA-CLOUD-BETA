import { describe, it, expect, vi, afterEach } from 'vitest';
import { persistBrandingFile, sanitizeJsonPayload } from '../src/services/settings.service.js';
import { PartnerService } from '../src/services/partner.service.js';
import { OperatorService } from '../src/services/operator.service.js';
import { KioskService } from '../src/services/kiosk.service.js';
import { VoucherService } from '../src/services/voucher.service.js';
import { createRateLimiter, clearAllRateLimitTimers } from '../src/middleware/rateLimit.middleware.js';

describe('Fase 1 Security Hardening (100% Offline Unit Tests)', () => {
  afterEach(() => {
    clearAllRateLimitTimers();
    delete process.env['TRUST_CLOUDFLARE_PROXY'];
  });

  describe('SVG Stored XSS & Base64 Guard (persistBrandingFile + sanitizeJsonPayload)', () => {
    it('rejects SVG data URLs, spoofed magic bytes, oversized payloads, and javascript: URIs', async () => {
      const svgPayload = `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"></svg>').toString('base64')}`;
      await expect(persistBrandingFile(svgPayload, 'logo')).rejects.toMatchObject({ statusCode: 400 });

      const fakePng = `data:image/png;base64,${Buffer.from('NOT_A_REAL_PNG_FILE_CONTENT').toString('base64')}`;
      await expect(persistBrandingFile(fakePng, 'logo')).rejects.toMatchObject({ statusCode: 400 });

      const oversized = `data:image/png;base64,${Buffer.alloc(2 * 1024 * 1024 + 100, 0x41).toString('base64')}`;
      await expect(persistBrandingFile(oversized, 'logo')).rejects.toMatchObject({ statusCode: 400 });

      await expect(persistBrandingFile('javascript:alert(1)', 'logo')).rejects.toMatchObject({ statusCode: 400 });
    });

    it('strips case-insensitive and whitespace-prefixed data: URLs in sanitizeJsonPayload', () => {
      const cleaned = sanitizeJsonPayload({
        safeText: 'Minja Studio',
        upperData: 'DATA:image/png;base64,AAAA',
        spacedData: '   data:image/jpeg;base64,BBBB',
        nested: { arr: ['ok', ' Data:text/html;base64,CCCC'] },
      });
      expect(cleaned.safeText).toBe('Minja Studio');
      expect((cleaned as any).upperData).toBeUndefined();
      expect((cleaned as any).spacedData).toBeUndefined();
      expect(cleaned.nested.arr).toEqual(['ok', '']);
    });
  });

  describe('Partner Mass Assignment & Kiosk Code Lockdown', () => {
    it('blocks partner self-update from modifying revenueSharePct, isActive, email, or password', async () => {
      const updateMock = vi.fn().mockResolvedValue({
        id: 'p1',
        name: 'Mitra Baru',
        email: 'mitra@example.com',
        phone: '08123',
        revenueSharePct: 70,
        isActive: true,
      });
      const prismaMock: any = {
        partner: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'p1',
            name: 'Mitra Lama',
            email: 'mitra@example.com',
            revenueSharePct: 70,
            isActive: true,
          }),
          update: updateMock,
        },
      };

      const svc = new PartnerService(prismaMock);
      await svc.updatePartner(
        'p1',
        {
          name: 'Mitra Baru',
          revenueSharePct: 100,
          isActive: false,
          email: 'hacked@evil.com',
          password: 'hackedpassword',
        },
        { allowAdminFields: false }
      );

      const passedData = updateMock.mock.calls[0][0].data;
      expect(passedData.name).toBe('Mitra Baru');
      expect(passedData.revenueSharePct).toBeUndefined();
      expect(passedData.isActive).toBeUndefined();
      expect(passedData.email).toBeUndefined();
      expect(passedData.passwordHash).toBeUndefined();
    });

    it('prevents Partner from mutating kiosk code in updatePartnerKiosk', async () => {
      const updateMock = vi.fn().mockResolvedValue({ id: 'k1', code: 'MJA-01', name: 'Booth Updated' });
      const prismaMock: any = {
        kiosk: {
          findFirst: vi.fn().mockResolvedValue({ id: 'k1', code: 'MJA-01', apiKey: 'key_1' }),
          update: updateMock,
        },
      };

      const svc = new PartnerService(prismaMock);
      await svc.updatePartnerKiosk('partner-1', 'k1', { name: 'Booth Updated', code: 'MJA' });

      const passedData = updateMock.mock.calls[0][0].data;
      expect(passedData.name).toBe('Booth Updated');
      expect(passedData.code).toBeUndefined();
    });
  });

  describe('RBAC Operator Isolation, Hardware ID Binding & Voucher Kiosk IDOR', () => {
    it('blocks single-booth operator from resending email or reprinting another booth session', async () => {
      const findFirstSession = vi.fn().mockResolvedValue(null);
      const prismaMock: any = {
        operator: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'op1',
            name: 'Kasir A',
            username: 'kasir_a',
            partnerId: 'p1',
            kioskId: 'kiosk-A',
          }),
        },
        session: {
          findFirst: findFirstSession,
        },
      };

      const svc = new OperatorService(prismaMock);
      await expect(svc.resendSessionEmail('op1', 'SES-BOOTH-B', 'victim@example.com')).rejects.toMatchObject({
        statusCode: 404,
      });
      // Must have queried ONLY kioskId: 'kiosk-A', NEVER fallen back to partnerId!
      expect(findFirstSession).toHaveBeenCalledTimes(1);
      expect(findFirstSession.mock.calls[0][0].where).toMatchObject({ id: 'SES-BOOTH-B', kioskId: 'kiosk-A' });

      findFirstSession.mockClear();
      await expect(svc.reprintSession('op1', 'SES-BOOTH-B', 1)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(findFirstSession).toHaveBeenCalledTimes(1);
    });

    it('rejects heartbeat omitting hardwareId when kiosk is already bound to a hardwareId', async () => {
      const prismaMock: any = {
        kiosk: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'k1',
            code: 'MJA-01',
            name: 'Booth 1',
            hardwareId: 'HW-BOUND-1234',
            status: 'ONLINE',
            isLocked: false,
            paperRemaining: 100,
            paperRollCapacity: 400,
            disabledPackageIds: [],
          }),
        },
      };

      const svc = new KioskService(prismaMock);
      await expect(svc.processHeartbeat('mja_key_1', {})).rejects.toMatchObject({ statusCode: 403 });
      await expect(svc.processHeartbeat('mja_key_1', { hardwareId: 'HW-CLONE-9999' })).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    it('rejects partner creating a voucher bound to another partner kioskId', async () => {
      const prismaMock: any = {
        kiosk: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
        voucher: {
          findUnique: vi.fn(),
        },
      };

      const svc = new VoucherService(prismaMock);
      await expect(
        svc.createVoucher({
          code: 'HACK10',
          discountType: 'percentage',
          discountValue: 10,
          validUntil: new Date(Date.now() + 86400_000).toISOString(),
          partnerId: 'partner-A',
          kioskId: 'kiosk-owned-by-partner-B',
        })
      ).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  describe('Rate Limiter Header Spoofing Protection', () => {
    it('ignores spoofed CF-Connecting-IP and X-Forwarded-For headers and enforces limit by validated request.ip', async () => {
      const limiter = createRateLimiter({ max: 2, timeWindowMs: 60_000, keyPrefix: 'test-spoof' });
      const makeReply = () => {
        const reply: any = {
          statusCode: 200,
          headers: {} as Record<string, any>,
          header(k: string, v: any) {
            this.headers[k] = v;
            return this;
          },
          status(code: number) {
            this.statusCode = code;
            return this;
          },
          send(payload: any) {
            this.payload = payload;
            return this;
          },
        };
        return reply;
      };

      for (let i = 0; i < 2; i++) {
        const reply = makeReply();
        await limiter(
          {
            ip: '203.0.113.50',
            headers: {
              'cf-connecting-ip': `198.51.100.${i + 1}`,
              'x-forwarded-for': `192.0.2.${i + 1}`,
            },
          } as any,
          reply
        );
        expect(reply.statusCode).toBe(200);
      }

      // 3rd request from SAME request.ip with DIFFERENT spoofed headers MUST be rate-limited (429)!
      const blockedReply = makeReply();
      await limiter(
        {
          ip: '203.0.113.50',
          headers: {
            'cf-connecting-ip': '198.51.100.99',
            'x-forwarded-for': '192.0.2.99',
          },
        } as any,
        blockedReply
      );
      expect(blockedReply.statusCode).toBe(429);
    });
  });
});
