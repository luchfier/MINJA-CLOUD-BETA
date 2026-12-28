// server/src/routes/operator.routes.ts
// REST Endpoints untuk Kasir Lapangan Booth (Tier 3 RBAC)
// Menangani login kasir, generate kode tunai PASS, pratinjau sesi terakhir, dan reprint darurat

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { OperatorService } from '../services/operator.service.js';
import { parseSafeInt } from '../utils/date.util.js';
import { requireOperatorAuth } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';

const operatorLoginSchema = z.object({
  username: z.string().min(3, 'Username minimal 3 karakter'),
  pin: z.string().min(4, 'PIN minimal 4 karakter').max(12, 'PIN maksimal 12 karakter'),
});

const generatePassSchema = z.object({
  packageId: z.string().optional(),
  amount: z.number().int().min(0).max(10_000_000, 'Nominal maksimal Rp 10.000.000 per tiket').optional(),
  type: z.enum(['SESSION', 'EXTRA_PRINT']).optional(),
  extraPrints: z.number().int().min(0).max(20).optional(),
  customerNote: z.string().trim().max(200, 'Catatan kasir maksimal 200 karakter').optional(),
  expiresInMinutes: z.number().int().min(5).max(1440).optional(),
  kioskId: z.string().optional(),
});

const updatePaperSchema = z.object({
  paperRemaining: z.number().int().min(0).max(2000),
  kioskId: z.string().optional(),
});

const reprintSessionSchema = z.object({
  sessionId: z.string().min(1, 'Session ID wajib disertakan'),
  copies: z.number().int().min(1).max(4).optional(),
  reason: z.string().trim().max(200, 'Alasan reprint maksimal 200 karakter').optional(),
});

const revokePassSchema = z.object({
  reason: z.string().trim().min(3, 'Alasan pembatalan minimal 3 karakter').max(200),
});

const resendEmailSchema = z.object({
  targetEmail: z.string().trim().email('Format alamat email tidak valid').optional().or(z.literal('')),
});

export async function operatorRoutes(app: FastifyInstance): Promise<void> {
  const operatorService = new OperatorService(app.prisma);
  const operatorLoginRateLimiter = createRateLimiter({
    max: 15,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'operator-login',
    message: 'Terlalu banyak percobaan login Kasir. Silakan tunggu 1 menit.',
  });
  const operatorGeneratePassRateLimiter = createRateLimiter({
    max: 30,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'operator-generate-pass',
    message: 'Terlalu banyak penerbitan kode PASS dalam 1 menit. Silakan tunggu sebentar.',
  });
  const operatorReprintRateLimiter = createRateLimiter({
    max: 15,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'operator-reprint',
    message: 'Terlalu banyak permintaan reprint darurat dalam 1 menit. Silakan tunggu sebentar.',
  });
  const operatorRevokeRateLimiter = createRateLimiter({
    max: 20,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'operator-revoke',
    message: 'Terlalu banyak pembatalan kode PASS dalam 1 menit. Silakan tunggu sebentar.',
  });
  const operatorResendEmailRateLimiter = createRateLimiter({
    max: 15,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'operator-resend-email',
    message: 'Terlalu banyak permintaan kirim ulang email dalam 1 menit. Silakan tunggu sebentar.',
  });
  const operatorUpdatePaperRateLimiter = createRateLimiter({
    max: 20,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'operator-update-paper',
    message: 'Terlalu banyak penyesuaian sisa kertas dalam 1 menit. Silakan tunggu sebentar.',
  });

  /**
   * POST /api/operator/login & /api/operator/auth/login
   * Login cepat kasir lapangan dengan Username & PIN
   */
  const handleOperatorLogin = async (request: any, reply: any) => {
    const body = operatorLoginSchema.parse(request.body);
    const result = await operatorService.operatorLogin(body.username, body.pin);
    sendSuccess(reply, result);
  };
  app.post('/api/operator/login', { preHandler: [operatorLoginRateLimiter] }, handleOperatorLogin);
  app.post('/api/operator/auth/login', { preHandler: [operatorLoginRateLimiter] }, handleOperatorLogin);

  /**
   * GET /api/operator/kiosk-status
   * Memeriksa telemetri booth tempat kasir bertugas (mendukung ?kioskId= untuk operator multi-booth)
   */
  app.get('/api/operator/kiosk-status', { preHandler: [requireOperatorAuth] }, async (request, reply) => {
    const operatorId = request.operatorId!;
    const query = request.query as { kioskId?: string };
    const status = await operatorService.getKioskStatus(operatorId, query.kioskId);
    sendSuccess(reply, status);
  });

  /**
   * GET /api/operator/shift-summary
   * Mengambil ringkasan penerimaan uang kasir & total tiket PASS shift hari ini
   */
  app.get('/api/operator/shift-summary', { preHandler: [requireOperatorAuth] }, async (request, reply) => {
    const operatorId = request.operatorId!;
    const summary = await operatorService.getOperatorShiftSummary(operatorId);
    sendSuccess(reply, summary);
  });

  /**
   * POST /api/operator/generate-pass & /api/operator/pass-code
   * Menerbitkan kode sesi tunai (PASS-XXXX) saat menerima pembayaran tunai di kasir
   */
  const handleGeneratePass = async (request: any, reply: any) => {
    const operatorId = request.operatorId!;
    const body = generatePassSchema.parse(request.body || {});
    const pass = await operatorService.generateCashPass(operatorId, body);
    sendSuccess(reply, pass, 201);
  };
  app.post('/api/operator/generate-pass', { preHandler: [operatorGeneratePassRateLimiter, requireOperatorAuth] }, handleGeneratePass);
  app.post('/api/operator/pass-code', { preHandler: [operatorGeneratePassRateLimiter, requireOperatorAuth] }, handleGeneratePass);

  /**
   * GET /api/operator/my-passes & /api/operator/passes
   * Mengambil riwayat kode PASS yang pernah diterbitkan oleh kasir ini
   */
  const handleGetPasses = async (request: any, reply: any) => {
    const operatorId = request.operatorId!;
    const query = request.query as { limit?: string };
    const limit = parseSafeInt(query.limit, 50, { min: 1, max: 200 });
    const passes = await operatorService.getOperatorPasses(operatorId, limit);
    sendSuccess(reply, passes);
  };
  app.get('/api/operator/my-passes', { preHandler: [requireOperatorAuth] }, handleGetPasses);
  app.get('/api/operator/passes', { preHandler: [requireOperatorAuth] }, handleGetPasses);

  /**
   * POST /api/operator/update-paper
   * Penyesuaian manual sisa kertas oleh operator kasir
   */
  app.post('/api/operator/update-paper', { preHandler: [operatorUpdatePaperRateLimiter, requireOperatorAuth] }, async (request, reply) => {
    const operatorId = request.operatorId!;
    const body = updatePaperSchema.parse(request.body);
    const result = await operatorService.updateOperatorPaper(operatorId, body.paperRemaining, body.kioskId);
    sendSuccess(reply, result);
  });

  /**
   * GET /api/operator/recent-sessions
   * Mengambil riwayat 20 sesi terakhir dengan pratinjau thumbnail & galeri 48 jam
   */
  app.get('/api/operator/recent-sessions', { preHandler: [requireOperatorAuth] }, async (request, reply) => {
    const operatorId = request.operatorId!;
    const query = request.query as { limit?: string; kioskId?: string };
    const limit = parseSafeInt(query.limit, 10, { min: 1, max: 100 });
    const sessions = await operatorService.getRecentSessions(operatorId, limit, query.kioskId);
    sendSuccess(reply, sessions);
  });

  /**
   * POST /api/operator/reprint-session & /api/operator/reprint
   * Memicu cetak ulang darurat (Reprint) untuk sesi tertentu yang mengalami kendala kertas macet
   */
  const handleReprint = async (request: any, reply: any) => {
    const operatorId = request.operatorId!;
    const body = reprintSessionSchema.parse(request.body);
    const result = await operatorService.reprintSession(
      operatorId,
      body.sessionId,
      body.copies,
      body.reason,
      request.ip
    );
    sendSuccess(reply, result);
  };
  app.post('/api/operator/reprint-session', { preHandler: [operatorReprintRateLimiter, requireOperatorAuth] }, handleReprint);
  app.post('/api/operator/reprint', { preHandler: [operatorReprintRateLimiter, requireOperatorAuth] }, handleReprint);

  /**
   * POST /api/operator/passes/:id/revoke
   * Membatalkan kode PASS ACTIVE milik kasir jika salah input (wajib alasan + AuditLog)
   */
  app.post('/api/operator/passes/:id/revoke', { preHandler: [operatorRevokeRateLimiter, requireOperatorAuth] }, async (request, reply) => {
    const operatorId = request.operatorId!;
    const { id } = request.params as { id: string };
    const body = revokePassSchema.parse(request.body || {});
    const result = await operatorService.revokeOperatorPass(operatorId, id, body.reason, request.ip);
    sendSuccess(reply, result);
  });

  /**
   * POST /api/operator/sessions/:id/resend-email
   * Mengirim ulang link galeri 48 jam ke email pelanggan dari Operator Portal
   */
  app.post('/api/operator/sessions/:id/resend-email', { preHandler: [operatorResendEmailRateLimiter, requireOperatorAuth] }, async (request, reply) => {
    const operatorId = request.operatorId!;
    const { id } = request.params as { id: string };
    const body = resendEmailSchema.parse(request.body || {});
    const result = await operatorService.resendSessionEmail(
      operatorId,
      id,
      body.targetEmail || undefined,
      request.ip
    );
    sendSuccess(reply, result);
  });
}
