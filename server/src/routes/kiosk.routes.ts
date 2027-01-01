// server/src/routes/kiosk.routes.ts
// REST Endpoints untuk Armada Multi-Kiosk (Control Tower)
// Mengatur pendaftaran mesin booth, remote lock, rotasi API key, dan penerimaan heartbeat

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { KioskService } from '../services/kiosk.service.js';
import { storageService } from '../services/storage.service.js';
import { releaseService } from '../services/release.service.js';
import { requireAdminAuth, requireBoothAuth } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';
import { AppError, ErrorCode } from '../types/common.types.js';

const createKioskSchema = z.object({
  name: z.string().min(2, 'Nama booth minimal 2 karakter'),
  location: z.string().min(2, 'Lokasi booth minimal 2 karakter'),
  code: z.string().optional(),
  paperRollCapacity: z.number().int().min(50).max(2000).optional(),
  partnerId: z.string().nullable().optional(),
  isLocked: z.boolean().optional(),
  lockReason: z.string().max(200).optional(),
});

const updateKioskSchema = z.object({
  name: z.string().min(2).optional(),
  location: z.string().min(2).optional(),
  paperRollCapacity: z.number().int().min(50).max(2000).optional(),
  partnerId: z.string().nullable().optional(),
});

const lockKioskSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().optional(),
  forceNow: z.boolean().optional(),
});

const heartbeatSchema = z.object({
  status: z.enum(['ONLINE', 'OFFLINE', 'IN_SESSION', 'PRINTING', 'MAINTENANCE']).optional(),
  paperRemaining: z.number().int().min(0).optional(),
  paperEpoch: z.string().max(64).optional(),
  printerStatus: z.string().optional(),
  cameraStatus: z.string().optional(),
  appVersion: z.string().optional(),
  activeSessionId: z.string().optional(),
  hardwareId: z.string().optional(),
});

const uploadUrlsSchema = z.object({
  sessionId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{3,80}$/, 'Format sessionId tidak valid'),
  files: z
    .array(
      z.object({
        fileName: z.string().trim().min(1).max(120),
        contentType: z.string().trim().max(80).optional(),
      })
    )
    .min(1, 'Minimal 1 berkas wajib disertakan')
    .max(25, 'Maksimal 25 berkas per permintaan'),
});

export async function kioskRoutes(app: FastifyInstance): Promise<void> {
  const kioskService = new KioskService(app.prisma);

  /**
   * GET /api/owner/kiosks
   * Mengambil daftar semua mesin booth beserta status dinamis dan metrik hari ini
   */
  app.get(
    '/api/owner/kiosks',
    { preHandler: [requireAdminAuth] },
    async (_request, reply) => {
      const list = await kioskService.listKiosks();
      sendSuccess(reply, list);
    }
  );

  /**
   * POST /api/owner/kiosks
   * Mendaftarkan mesin booth baru & auto-generate API Key kriptografis
   */
  app.post(
    '/api/owner/kiosks',
    { preHandler: [requireAdminAuth] },
    async (request, reply) => {
      const body = createKioskSchema.parse(request.body);
      const created = await kioskService.createKiosk(body, {
        adminId: request.admin?.sub ?? null,
        ipAddress: request.ip,
      });
      sendSuccess(reply, created, 201);
    }
  );

  /**
   * PATCH /api/owner/kiosks/:id
   * Memperbarui detail nama/lokasi/kapasitas kertas booth
   */
  const handleUpdateKiosk = async (request: any, reply: any) => {
    const params = request.params as { id: string };
    const body = updateKioskSchema.parse(request.body);
    const updated = await kioskService.updateKiosk(params.id, body);
    sendSuccess(reply, updated);
  };
  app.patch('/api/owner/kiosks/:id', { preHandler: [requireAdminAuth] }, handleUpdateKiosk);
  app.patch('/api/admin/kiosks/:id', { preHandler: [requireAdminAuth] }, handleUpdateKiosk);

  /**
   * POST /api/owner/kiosks/:id/lock
   * Mengunci atau membuka mesin booth tertentu dari jarak jauh (Remote Lock)
   */
  app.post(
    '/api/owner/kiosks/:id/lock',
    { preHandler: [requireAdminAuth] },
    async (request, reply) => {
      const params = request.params as { id: string };
      const body = lockKioskSchema.parse(request.body);
      const result = await kioskService.toggleLock(params.id, body.enabled, body.reason, body.forceNow);
      sendSuccess(reply, result);
    }
  );

  /**
   * POST /api/owner/kiosks/:id/rotate-key
   * Regenerasi API Key baru untuk komputer booth
   */
  app.post(
    '/api/owner/kiosks/:id/rotate-key',
    { preHandler: [requireAdminAuth] },
    async (request, reply) => {
      const params = request.params as { id: string };
      const result = await kioskService.rotateApiKey(params.id);
      sendSuccess(reply, result);
    }
  );

  /**
   * DELETE /api/owner/kiosks/:id
   * Menghapus registrasi mesin booth
   */
  app.delete(
    '/api/owner/kiosks/:id',
    { preHandler: [requireAdminAuth] },
    async (request, reply) => {
      const params = request.params as { id: string };
      const result = await kioskService.deleteKiosk(params.id, {
        adminId: request.admin?.sub ?? null,
        ipAddress: request.ip,
      });
      sendSuccess(reply, result);
    }
  );

  const heartbeatRateLimiter = createRateLimiter({
    max: 120,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'kiosk-hb',
    message: 'Terlalu banyak permintaan heartbeat dari alamat ini.',
  });

  const uploadUrlsRateLimiter = createRateLimiter({
    max: 60,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'kiosk-upload-urls',
    message: 'Terlalu banyak permintaan presigned upload URL. Silakan coba beberapa detik lagi.',
  });

  /**
   * POST /api/kiosk/upload-urls
   * Menerbitkan Presigned PUT URL R2 berbatas waktu (10 menit) yang terkunci khusus prefix sesi booth ini.
   * Menggantikan broadcast master S3_ACCESS_KEY/S3_SECRET_KEY ke mesin booth (Opsi A).
   */
  app.post(
    '/api/kiosk/upload-urls',
    { preHandler: [uploadUrlsRateLimiter, requireBoothAuth] },
    async (request: any, reply) => {
      if (request.kiosk?.isLocked) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          'Unggahan ditolak karena mesin booth sedang dikunci oleh pengelola.'
        );
      }

      const body = uploadUrlsSchema.parse(request.body || {});

      // Isolasi lintas-tenant: jika sesi sudah terdaftar di DB, pastikan bukan milik booth lain
      const existingSession = await app.prisma.session.findUnique({
        where: { id: body.sessionId },
        select: { id: true, kioskId: true },
      });
      if (
        existingSession &&
        existingSession.kioskId &&
        request.kioskId &&
        existingSession.kioskId !== request.kioskId
      ) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          'Akses ditolak: sesi foto ini dimiliki oleh unit booth lain.'
        );
      }

      const uploadUrls = await storageService.createPresignedUploadUrls(
        body.sessionId,
        body.files,
        600
      );

      sendSuccess(reply, {
        sessionId: body.sessionId,
        uploadUrls,
        expiresInSeconds: 600,
      });
    }
  );

  const releaseCheckRateLimiter = createRateLimiter({
    max: 30,
    timeWindowMs: 60_000,
    keyPrefix: 'kiosk-release',
  });

  /**
   * GET /api/kiosk/release/latest?channel=stable|beta
   * Mengembalikan manifest rilis tertandatangani Ed25519 dari R2 (RAM cache 60 dtk, 0 query Supabase)
   */
  app.get(
    '/api/kiosk/release/latest',
    { preHandler: [releaseCheckRateLimiter, requireBoothAuth] },
    async (request, reply) => {
      const query = (request.query || {}) as { channel?: string };
      const data = await releaseService.getLatestRelease(query.channel || 'stable');
      sendSuccess(reply, data);
    }
  );

  /**
   * POST /api/kiosk/release/download-url
   * Menerbitkan Presigned GET URL 10 menit langsung ke bucket R2 privat rilis (0 bandwidth VPS)
   */
  app.post(
    '/api/kiosk/release/download-url',
    { preHandler: [releaseCheckRateLimiter, requireBoothAuth] },
    async (request, reply) => {
      const body = z
        .object({
          channel: z.enum(['stable', 'beta']).default('stable'),
          version: z.string().trim().min(1).max(64),
        })
        .parse(request.body || {});
      const data = await releaseService.createReleaseDownloadUrl(body.channel, body.version);
      sendSuccess(reply, data);
    }
  );

  /**
   * POST /api/kiosk/heartbeat
   * Endpoint publik yang dipanggil berkala oleh setiap komputer booth fisik
   * Diotentikasi via header `x-booth-key`
   */
  app.post('/api/kiosk/heartbeat', { preHandler: [heartbeatRateLimiter] }, async (request, reply) => {
    const rawKey = request.headers['x-booth-key'];
    const apiKey = typeof rawKey === 'string' ? rawKey.trim() : '';

    if (!apiKey) {
      return reply.status(401).send({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Header X-Booth-Key wajib disertakan untuk otentikasi komputer booth.',
        },
      });
    }

    const body = heartbeatSchema.parse(request.body || {});

    try {
      const result = await kioskService.processHeartbeat(apiKey, body, request.ip);
      return reply.send({
        success: true,
        data: result,
      });
    } catch (err: any) {
      // Jangan ubah error koneksi DB sementara menjadi 401 UNAUTHORIZED (bisa menyesatkan kiosk seolah lisensi dicabut)
      const explicitStatus = typeof err?.statusCode === 'number' ? err.statusCode : typeof err?.status === 'number' ? err.status : null;
      const statusCode = explicitStatus || 503;
      const errorCode =
        err?.code ||
        (statusCode === 403 ? 'FORBIDDEN' : statusCode === 401 ? 'UNAUTHORIZED' : 'SERVICE_UNAVAILABLE');
      return reply.status(statusCode).send({
        success: false,
        error: {
          code: errorCode,
          message: err?.message || 'Layanan telemetri booth sedang sibuk. Silakan coba lagi.',
        },
      });
    }
  });

  /**
   * POST /api/owner/kiosks/:id/reset-hardware
   * Melepas ikatan hardware ID booth fisik agar dapat dipasang di PC baru
   */
  app.post(
    '/api/owner/kiosks/:id/reset-hardware',
    { preHandler: [requireAdminAuth] },
    async (request: any, reply) => {
      const { id } = request.params;
      const result = await kioskService.resetHardwareBinding(id);
      sendSuccess(reply, result);
    }
  );
}
