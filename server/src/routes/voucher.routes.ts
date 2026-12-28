// src/routes/voucher.routes.ts
// Route handler untuk Validasi & Konsumsi Voucher Promosi oleh Booth Kiosk

import type { FastifyInstance } from 'fastify';
import { VoucherService } from '../services/voucher.service.js';
import { validateVoucherSchema, consumeVoucherSchema } from '../schemas/voucher.schema.js';
import { requireBoothAuth } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';

export async function voucherRoutes(app: FastifyInstance): Promise<void> {
  const voucherService = new VoucherService(app.prisma);
  const validateRateLimiter = createRateLimiter({
    max: 30,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'voucher-validate',
    message: 'Terlalu banyak percobaan validasi kode promo. Silakan tunggu 1 menit.',
  });

  const consumeRateLimiter = createRateLimiter({
    max: 30,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'voucher-consume',
    message: 'Terlalu banyak permintaan konsumsi voucher. Silakan coba sesaat lagi.',
  });

  /**
   * POST /api/vouchers/validate
   * Validasi kode voucher untuk pelanggan booth (Wajib X-Booth-Key agar tidak dapat di-probing publik)
   */
  app.post(
    '/api/vouchers/validate',
    { preHandler: [validateRateLimiter, requireBoothAuth] },
    async (request, reply) => {
      const body = validateVoucherSchema.parse(request.body);
      const result = await voucherService.validateVoucher(body, request.kiosk);
      sendSuccess(reply, result);
    }
  );

  /**
   * POST /api/vouchers/consume
   * Mengonsumsi kuota voucher saat pembayaran/sesi lunas (Wajib X-Booth-Key)
   */
  app.post(
    '/api/vouchers/consume',
    { preHandler: [consumeRateLimiter, requireBoothAuth] },
    async (request, reply) => {
      const body = consumeVoucherSchema.parse(request.body || {});
      const result = await voucherService.recordVoucherUsage(body.code, body.sessionId, request.kiosk);
      sendSuccess(reply, result);
    }
  );
}
