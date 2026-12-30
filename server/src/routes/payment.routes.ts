// src/routes/payment.routes.ts
// Route handler untuk:
// 1. Pembayaran QRIS DOKU SNAP BI Terpusat (Generate QR, Zero-Egress Status Polling, Webhook Instan, Health Check)
// 2. Penukaran Kode Akses Tunai (PASS-XXXX) & Cetak Tambahan dari Booth Kiosk

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AccessCodeService } from '../services/accessCode.service.js';
import { DokuService } from '../services/doku.service.js';
import { requireBoothAuth } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';

export async function paymentRoutes(app: FastifyInstance): Promise<void> {
  const accessCodeService = new AccessCodeService(app.prisma);
  const dokuService = new DokuService(app.prisma);

  const dokuChargeRateLimiter = createRateLimiter({
    max: 30,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'doku-charge',
    message: 'Terlalu banyak permintaan pembuatan QRIS. Silakan coba sesaat lagi.',
  });

  const dokuStatusRateLimiter = createRateLimiter({
    max: 90,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'doku-status',
    message: 'Terlalu banyak permintaan pengecekan status pembayaran. Silakan tunggu sesaat.',
  });

  const dokuWebhookRateLimiter = createRateLimiter({
    max: 180,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'doku-webhook',
    message: 'Batas permintaan webhook tercapai.',
  });

  const redeemCodeRateLimiter = createRateLimiter({
    max: 20,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'redeem-pass',
    message: 'Terlalu banyak percobaan penukaran kode akses. Silakan tunggu 1 menit.',
  });

  // ============================================================
  // 1. DOKU SNAP BI DIRECT QRIS (TERPUSAT DI VPS CLOUD)
  // ============================================================

  /**
   * GET /api/payments/doku/health
   * Pengecekan kesiapan gateway QRIS DOKU (Checkout API / SNAP BI) untuk layar Admin & Kiosk Booth
   */
  app.get('/api/payments/doku/health', { preHandler: [requireBoothAuth] }, async (_request, reply) => {
    const status = dokuService.getConfigStatus();
    const modeLabel = status.mode === 'checkout' ? 'DOKU Checkout' : 'DOKU SNAP BI';
    sendSuccess(reply, {
      configured: status.configured,
      mode: status.mode,
      checkoutMethods: status.checkoutMethods,
      isProduction: status.isProduction,
      environment: status.environment,
      message: status.configured
        ? `Pembayaran QRIS ${modeLabel} (${status.isProduction ? 'Production' : 'Sandbox'}) aktif terpusat di Minja Cloud.`
        : `Gateway ${modeLabel} di server Cloud belum lengkap (${status.missingFields.join(', ')}).`,
    });
  });

  /**
   * POST /api/payments/doku/qris/charge
   * Membuat tagihan QRIS dinamis (EMVCo qrContent) dari Booth Kiosk melalui DOKU SNAP BI
   */
  app.post('/api/payments/doku/qris/charge', { preHandler: [dokuChargeRateLimiter, requireBoothAuth] }, async (request: any, reply) => {
    const schema = z.object({
      orderId: z.string().min(4).max(64),
      grossAmount: z.number().int().min(100),
      sessionId: z.string().max(80).optional(),
      itemName: z.string().max(100).optional(),
      validitySeconds: z.number().int().min(60).max(3600).optional(),
    });
    const body = schema.parse(request.body);
    const result = await dokuService.createQrisCharge({
      orderId: body.orderId,
      grossAmount: body.grossAmount,
      sessionId: body.sessionId,
      kioskId: request.kiosk?.id,
      kioskCode: request.kiosk?.code,
      partnerId: request.kiosk?.partnerId ?? null,
      itemName: body.itemName,
      validitySeconds: body.validitySeconds,
    });

    if (!result.success) {
      return reply.status(502).send({
        success: false,
        error: {
          code: 'DOKU_QRIS_ERROR',
          message: result.error || 'Gagal membuat QRIS DOKU.',
        },
        data: result,
        timestamp: new Date().toISOString(),
      });
    }

    sendSuccess(reply, result, 201);
  });

  /**
   * GET /api/payments/doku/qris/status/:orderId
   * Polling status pembayaran dari Booth Kiosk (baca RAM VPS = 0 egress Supabase + throttled fallback query DOKU)
   */
  app.get('/api/payments/doku/qris/status/:orderId', { preHandler: [dokuStatusRateLimiter, requireBoothAuth] }, async (request: any, reply) => {
    const { orderId } = request.params as { orderId: string };
    const result = await dokuService.getOrderStatus(orderId, request.kiosk?.id);
    sendSuccess(reply, result);
  });

  /**
   * POST /api/payments/doku/webhook
   * Endpoint Callback/Notification resmi DOKU SNAP BI QRIS
   * Dienkapsulasi dengan content-type parser raw string agar verifikasi X-SIGNATURE akurat 100%
   */
  await app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
      const raw = typeof body === 'string' ? body : String(body || '');
      try {
        const parsed = raw.trim() ? JSON.parse(raw) : {};
        done(null, { __rawBody: raw, __parsed: parsed });
      } catch (err: any) {
        done(err, undefined);
      }
    });

    webhookScope.post('/api/payments/doku/webhook', { preHandler: [dokuWebhookRateLimiter] }, async (request, reply) => {
      const wrapped = request.body as { __rawBody?: string; __parsed?: Record<string, any> } | undefined;
      const rawBody = wrapped?.__rawBody ?? JSON.stringify(request.body || {});
      const parsedBody = wrapped?.__parsed ?? ((request.body as Record<string, any>) || {});
      const endpointPath = (request.url || '/api/payments/doku/webhook').split('?')[0];

      const result = await dokuService.handleWebhookNotification({
        method: 'POST',
        endpointPath,
        rawBody,
        body: parsedBody,
        headers: request.headers as Record<string, string | string[] | undefined>,
      });

      return reply.status(result.httpStatus).send({
        responseCode: result.responseCode,
        responseMessage: result.responseMessage,
      });
    });

    /**
     * POST /api/payments/doku/checkout-webhook
     * Endpoint HTTP Notification resmi DOKU Checkout (HMACSHA256 + SHA-256 Digest)
     * Mengembalikan HTTP 200 OK sesuai spesifikasi DOKU Checkout Notification
     */
    webhookScope.post('/api/payments/doku/checkout-webhook', { preHandler: [dokuWebhookRateLimiter] }, async (request, reply) => {
      const wrapped = request.body as { __rawBody?: string; __parsed?: Record<string, any> } | undefined;
      const rawBody = wrapped?.__rawBody ?? JSON.stringify(request.body || {});
      const parsedBody = wrapped?.__parsed ?? ((request.body as Record<string, any>) || {});
      const endpointPath = (request.url || '/api/payments/doku/checkout-webhook').split('?')[0];

      const result = await dokuService.handleCheckoutWebhookNotification({
        endpointPath,
        rawBody,
        body: parsedBody,
        headers: request.headers as Record<string, string | string[] | undefined>,
      });

      return reply.status(result.httpStatus).send({
        status: result.responseCode,
        message: result.responseMessage,
      });
    });
  });

  // ============================================================
  // 2. PENUKARAN KODE AKSES TUNAI (PASS-XXXX) & EXTRA PRINT
  // ============================================================

  /**
   * POST /api/payments/redeem-access-code & POST /api/access-codes/redeem
   * Penukaran kode akses tunai (PASS-XXXX) oleh pelanggan di layar booth kiosk
   */
  const handleRedeemAccessCode = async (request: any, reply: any) => {
    const schema = z.object({
      sessionId: z.string().min(1),
      code: z.string().min(1),
    });
    const { sessionId, code } = schema.parse(request.body);
    const result = await accessCodeService.redeemAccessCode(sessionId, code, request.kiosk);
    sendSuccess(reply, result);
  };

  app.post('/api/payments/redeem-access-code', { preHandler: [redeemCodeRateLimiter, requireBoothAuth] }, handleRedeemAccessCode);
  app.post('/api/access-codes/redeem', { preHandler: [redeemCodeRateLimiter, requireBoothAuth] }, handleRedeemAccessCode);

  /**
   * POST /api/payments/redeem-extra-print-code
   * Menukarkan kode akses tiket CETAK TAMBAHAN (EXTRA_PRINT) di bilik booth
   */
  app.post(
    '/api/payments/redeem-extra-print-code',
    { preHandler: [redeemCodeRateLimiter, requireBoothAuth] },
    async (request: any, reply) => {
      const schema = z.object({
        sessionId: z.string().min(1),
        code: z.string().min(1),
        requiredPrints: z.number().int().positive().optional(),
        packageId: z.string().optional(),
      });
      const { sessionId, code, requiredPrints, packageId } = schema.parse(request.body);
      const result = await accessCodeService.redeemExtraPrintAccessCode(
        sessionId,
        code,
        requiredPrints,
        request.kiosk,
        packageId
      );
      sendSuccess(reply, result);
    }
  );
}
