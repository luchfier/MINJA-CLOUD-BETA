// src/routes/delivery.routes.ts
// Route handler untuk Distribusi Digital (Galeri Cloudflare R2 & Pengiriman Soft File Email)

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { DeliveryService } from '../services/delivery.service.js';
import { ALLOWED_UPLOAD_EXT_TO_MIME } from '../services/storage.service.js';
import { AppError } from '../types/common.types.js';
import { sendEmailSchema } from '../schemas/delivery.schema.js';
import { requireBoothAuth } from '../middleware/auth.middleware.js';
import { sendSuccess } from '../middleware/error.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import { formatSessionDigits } from '../utils/session.util.js';

export async function deliveryRoutes(app: FastifyInstance): Promise<void> {
  const deliveryService = new DeliveryService(app.prisma);

  /**
   * GET /api/sessions/:sessionId/gallery & /api/sessions/:sessionId/gallery-url
   * Mengambil tautan galeri privat berbatas waktu (48 jam) & QR code string
   */
  const handleGetGallery = async (request: any, reply: any) => {
    const { sessionId } = request.params as { sessionId: string };
    const { pin, token } = (request.query || {}) as { pin?: string; token?: string };
    const gallery = await deliveryService.getOrCreateGallery(sessionId, {
      preferredPin: pin,
      preferredToken: token,
      callerKioskId: request.kioskId,
    });
    sendSuccess(reply, gallery);
  };

  app.get('/api/sessions/:sessionId/gallery', { preHandler: [requireBoothAuth] }, handleGetGallery);
  app.get('/api/sessions/:sessionId/gallery-url', { preHandler: [requireBoothAuth] }, handleGetGallery);

  const emailSendRateLimiter = createRateLimiter({
    max: 15,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'session-email',
    message: 'Terlalu banyak permintaan pengiriman email. Silakan tunggu 1 menit.',
  });

  /**
   * POST /api/sessions/:sessionId/email
   * Mengirimkan tautan galeri foto langsung ke alamat email pelanggan
   */
  app.post(
    '/api/sessions/:sessionId/email',
    { preHandler: [emailSendRateLimiter, requireBoothAuth] },
    async (request: any, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const body = sendEmailSchema.parse(request.body);
      const result = await deliveryService.sendEmailNotification(
        sessionId,
        body.email,
        request.kioskId
      );
      sendSuccess(reply, result);
    }
  );

  // Rate limiters untuk melindungi endpoint publik dari brute force PIN & spam download ZIP
  // Disesuaikan agar beberapa pelanggan di Wi-Fi mall/kafe bersama tidak terkena false-positive 429
  const galleryLookupRateLimiter = createRateLimiter({
    max: 20,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'gal-lookup',
    message: 'Terlalu banyak percobaan pencarian PIN galeri. Silakan tunggu 1 menit sebelum mencoba lagi.',
  });

  const sessionKeySuffix = (req: any): string => String(req?.params?.sessionId || '').slice(0, 64);

  const galleryZipRateLimiter = createRateLimiter({
    max: 10,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'gal-zip',
    keySuffix: sessionKeySuffix,
    message: 'Pengunduhan berkas ZIP dibatasi maksimal 10 kali per menit. Silakan tunggu sesaat.',
  });

  const galleryStatusRateLimiter = createRateLimiter({
    max: 45,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'gal-status',
    keySuffix: sessionKeySuffix,
    message: 'Terlalu banyak permintaan pengecekan status galeri. Silakan tunggu sebentar.',
  });

  const galleryDetailRateLimiter = createRateLimiter({
    max: 60,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'gal-detail',
    keySuffix: sessionKeySuffix,
    message: 'Terlalu banyak percobaan akses galeri. Silakan tunggu 1 menit.',
  });

  const galleryDownloadRateLimiter = createRateLimiter({
    max: 120,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'gal-dl',
    keySuffix: sessionKeySuffix,
    message: 'Batas unduhan berkas per menit tercapai. Silakan tunggu sebentar.',
  });

  /**
   * POST /api/public/gallery/lookup
   * Pencarian galeri foto oleh pelanggan via Nomor Sesi (4 digit / full) & PIN 4-digit
   */
  app.post(
    '/api/public/gallery/lookup',
    { preHandler: [galleryLookupRateLimiter] },
    async (request, reply) => {
      const { sessionNumber, pin } = (request.body || {}) as {
        sessionNumber?: string;
        pin?: string;
      };

      const cleanSession = (sessionNumber || '').trim();
      const cleanPin = (pin || '').trim();

      if (!cleanSession || !cleanPin) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'PARAM_REQUIRED',
            message: 'Nomor sesi dan PIN wajib diisi.',
          },
        });
      }

      const result = await deliveryService.lookupGallery(cleanSession, cleanPin);
      sendSuccess(reply, result);
    }
  );

  /**
   * GET /api/public/gallery/:sessionId/status
   * Pengecekan status ketersediaan foto secara cepat untuk auto-polling di mobile web
   */
  app.get(
    '/api/public/gallery/:sessionId/status',
    { preHandler: [galleryStatusRateLimiter] },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const { token, init } = (request.query as { token?: string; init?: string }) || {};

      if (!token) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'TOKEN_REQUIRED',
            message: 'Token verifikasi wajib disertakan.',
          },
        });
      }

      const result = await deliveryService.getGalleryStatus(sessionId, token, {
        trackAccess: init === '1',
      });
      sendSuccess(reply, result);
    }
  );

  /**
   * GET /api/public/gallery/:sessionId
   * Akses publik untuk smartphone pelanggan mengunduh foto (JSON format)
   */
  app.get(
    '/api/public/gallery/:sessionId',
    { preHandler: [galleryDetailRateLimiter] },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const { token } = (request.query as { token?: string }) || {};

      if (!token) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'TOKEN_REQUIRED',
            message: 'Parameter token verifikasi galeri wajib disertakan.',
          },
        });
      }

      const galleryData = await deliveryService.getPublicGallery(sessionId, token);
      sendSuccess(reply, galleryData);
    }
  );

  const escapeHtmlAttr = (val: string): string =>
    val
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const buildContentDisposition = (fileName: string): string => {
    const asciiSafe = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\;\r\n]/g, '_');
    return `attachment; filename="${asciiSafe}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
  };

  let cachedSpaTemplate: { html: string; mtimeMs: number; indexPath: string } | null = null;
  const spaDistCandidates = [
    path.resolve(process.cwd(), 'frontend/dist'),
    path.resolve(process.cwd(), '../frontend/dist'),
    path.resolve(process.cwd(), 'minja-cloud/frontend/dist'),
    '/var/www/minja-cloud/frontend/dist',
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist'),
  ];

  const loadSpaTemplate = async (): Promise<string | null> => {
    for (const distDir of spaDistCandidates) {
      const indexPath = path.join(distDir, 'index.html');
      try {
        const stat = await fs.promises.stat(indexPath);
        if (cachedSpaTemplate && cachedSpaTemplate.indexPath === indexPath && cachedSpaTemplate.mtimeMs === stat.mtimeMs) {
          return cachedSpaTemplate.html;
        }
        const html = await fs.promises.readFile(indexPath, 'utf-8');
        cachedSpaTemplate = { html, mtimeMs: stat.mtimeMs, indexPath };
        return html;
      } catch {
        // Coba kandidat dist berikutnya
      }
    }
    return null;
  };

  /**
   * GET /s/:sessionId & GET /gallery/:sessionId
   * Menyajikan React Stitch Lumina SPA (index.html) langsung dari backend Fastify (Async + Cached)
   */
  const handleHtmlGallery = async (request: any, reply: any) => {
    const { sessionId } = request.params as { sessionId: string };
    const { token } = (request.query as { token?: string }) || {};

    const templateHtml = await loadSpaTemplate();
    if (templateHtml) {
      let html = templateHtml;

      try {
        const sessionCode = formatSessionDigits(sessionId);
        const sessionTitle = escapeHtmlAttr(`Foto Sesi #${sessionCode} — Galeri MinjaBooth`);
        const sessionDesc = escapeHtmlAttr(
          `Lihat dan unduh foto studio resolusi tinggi serta video momen sesi #${sessionCode} dari MinjaBooth.`
        );
        const sessionUrl = escapeHtmlAttr(
          `https://gallery.minja.my.id/s/${encodeURIComponent(sessionId)}${token ? `?token=${encodeURIComponent(token)}` : ''}`
        );

        let imageUrl = 'https://minja.my.id/images/landing/showcase-candid-1.jpg';
        // Hanya baca thumbnail sesi dari R2 jika token verifikasi valid & belum kedaluwarsa (tanpa signing semua video)
        if (token) {
          try {
            await deliveryService.verifyGalleryAccess(sessionId, token);
            const items = await deliveryService.storageService.listSessionGalleryItems(sessionId, {
              skipSigning: true,
            });
            const firstFrame =
              items.find((i) => i.fileType === 'layout_4r') ||
              items.find((i) => i.fileType === 'raw_photo');
            if (firstFrame?.key) {
              // Tanda tangani 1 gambar OG hingga 48 jam agar preview WhatsApp/IG tidak langsung 403 setelah 30 menit
              imageUrl = await deliveryService.storageService.getPresignedDownloadUrl(
                firstFrame.key,
                48 * 3600
              );
            }
          } catch {
            // Tetap pakai gambar default jika token belum valid / kedaluwarsa
          }
        }
        const safeImageUrl = escapeHtmlAttr(imageUrl);

        // Gunakan function replacer agar karakter $ (mis. $&, $1) tidak pernah merusak HTML OG tag
        html = html
          .replace(/<title>.*?<\/title>/i, () => `<title>${sessionTitle}</title>`)
          .replace(/<meta\s+property="og:title"\s+content=".*?"\s*\/?>/i, () => `<meta property="og:title" content="${sessionTitle}" />`)
          .replace(/<meta\s+name="twitter:title"\s+content=".*?"\s*\/?>/i, () => `<meta name="twitter:title" content="${sessionTitle}" />`)
          .replace(/<meta\s+property="og:description"[\s\S]*?\/?>/i, () => `<meta property="og:description" content="${sessionDesc}" />`)
          .replace(/<meta\s+name="twitter:description"[\s\S]*?\/?>/i, () => `<meta name="twitter:description" content="${sessionDesc}" />`)
          .replace(/<meta\s+property="og:image"\s+content=".*?"\s*\/?>/i, () => `<meta property="og:image" content="${safeImageUrl}" />`)
          .replace(/<meta\s+name="twitter:image"\s+content=".*?"\s*\/?>/i, () => `<meta name="twitter:image" content="${safeImageUrl}" />`)
          .replace(/<meta\s+property="og:url"\s+content=".*?"\s*\/?>/i, () => `<meta property="og:url" content="${sessionUrl}" />`);
      } catch {
        // Fallback ke template default tanpa injeksi
      }

      if (token) {
        reply.header('Cache-Control', 'private, no-store');
      }
      return reply.type('text/html; charset=utf-8').send(html);
    }

    // Cegah infinite redirect loop jika request sudah datang dari gallery.minja.my.id
    const reqHost = String(request.headers?.host || '').toLowerCase();
    if (reqHost.startsWith('gallery.')) {
      return reply
        .status(503)
        .type('text/html; charset=utf-8')
        .send('<!doctype html><html><body style="font-family:sans-serif;text-align:center;padding:48px;"><h2>Galeri sedang diperbarui</h2><p>Mohon muat ulang halaman beberapa saat lagi.</p></body></html>');
    }

    const queryPart = token ? `?token=${encodeURIComponent(token)}` : '';
    return reply.redirect(`https://gallery.minja.my.id/s/${encodeURIComponent(sessionId)}${queryPart}`, 302);
  };

  const galleryHtmlRateLimiter = createRateLimiter({
    max: 60,
    timeWindowMs: 60 * 1000,
    keyPrefix: 'gal-html',
    message: 'Terlalu banyak permintaan halaman galeri. Silakan tunggu sebentar.',
  });

  app.get('/s/:sessionId', { preHandler: [galleryHtmlRateLimiter] }, handleHtmlGallery);
  app.get('/gallery/:sessionId', { preHandler: [galleryHtmlRateLimiter] }, handleHtmlGallery);

  /**
   * GET /api/public/gallery/:sessionId/download/:fileName
   * Endpoint unduh soft file langsung dari Cloudflare R2 dengan header Content-Disposition attachment (RFC 6266)
   */
  app.get(
    '/api/public/gallery/:sessionId/download/:fileName',
    { preHandler: [galleryDownloadRateLimiter] },
    async (request, reply) => {
      const { sessionId, fileName } = request.params as { sessionId: string; fileName: string };
      const { token, key } = (request.query || {}) as { token?: string; key?: string };

      await deliveryService.verifyGalleryAccess(sessionId, token || '');

      const safeSessionId = path.basename(sessionId);
      const safeFileName = path.basename(fileName);
      const ext = path.extname(safeFileName).toLowerCase();
      const mime = ALLOWED_UPLOAD_EXT_TO_MIME[ext];
      if (!mime) {
        return reply.status(404).send({
          success: false,
          error: { code: 'FILE_NOT_FOUND', message: 'Jenis berkas tidak didukung untuk unduhan galeri.' },
        });
      }

      const objectKey = await deliveryService.storageService.resolveSessionObjectKey(
        safeSessionId,
        safeFileName,
        key
      );

      let stream = await deliveryService.storageService.getObjectStream(objectKey);
      if (!stream && !key) {
        // Fallback jika file berada di subfolder R2 (tanpa signing sia-sia)
        const items = await deliveryService.storageService.listSessionGalleryItems(safeSessionId, {
          skipSigning: true,
        });
        const matched = items.find((it) => it.fileName === safeFileName);
        if (matched && matched.key !== objectKey) {
          stream = await deliveryService.storageService.getObjectStream(matched.key);
        }
      }

      if (stream) {
        // Pastikan stream R2 langsung dihancurkan bila klien memutus koneksi atau socket idle > 35 dtk
        reply.raw.once('close', () => {
          if (!reply.raw.writableEnded && typeof stream?.destroy === 'function') {
            stream.destroy();
          }
        });
        if (typeof reply.raw.setTimeout === 'function') {
          reply.raw.setTimeout(35_000, () => {
            if (!reply.raw.writableEnded) {
              stream?.destroy();
              reply.raw.destroy();
            }
          });
        }
        stream.once('error', (streamErr: any) => {
          console.warn(`[DeliveryRoutes] Download stream error (${safeSessionId}/${safeFileName}):`, streamErr?.message || streamErr);
          if (!reply.raw.writableEnded) {
            reply.raw.destroy();
          }
        });

        reply.header('Content-Type', mime);
        reply.header('Content-Disposition', buildContentDisposition(safeFileName));
        const contentLength = (stream as any)._contentLength;
        if (typeof contentLength === 'number' && Number.isFinite(contentLength) && contentLength >= 0) {
          reply.header('Content-Length', String(contentLength));
        }
        reply.header('Cache-Control', 'private, max-age=3600');
        reply.header('X-Accel-Buffering', 'no');
        return reply.send(stream);
      }

      return reply.status(404).send({
        success: false,
        error: { code: 'FILE_NOT_FOUND', message: 'Berkas tidak ditemukan di penyimpanan Cloud R2.' },
      });
    }
  );

  /**
   * GET /api/public/gallery/:sessionId/download-zip/preflight
   * Validasi ketersediaan slot ZIP, masa berlaku, dan batas 150 MB sebelum browser memicu navigasi download
   */
  app.get(
    '/api/public/gallery/:sessionId/download-zip/preflight',
    { preHandler: [galleryDownloadRateLimiter] },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const query = (request.query || {}) as { token?: string };
      const token = query.token;

      if (!token) {
        return reply.status(401).send({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Token verifikasi galeri wajib disertakan.' },
        });
      }

      const info = await deliveryService.checkGalleryZipAvailability(sessionId, token);
      return reply.status(200).send({
        success: true,
        data: info,
      });
    }
  );

  /**
   * GET /api/public/gallery/:sessionId/download-zip
   * Mengemas seluruh foto & video sesi dari Cloudflare R2 menjadi satu file ZIP tunggal secara streaming
   */
  app.get(
    '/api/public/gallery/:sessionId/download-zip',
    { preHandler: [galleryZipRateLimiter] },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const query = (request.query || {}) as { token?: string };
      const token = query.token;

      if (!token) {
        return reply.status(401).send({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Token verifikasi galeri wajib disertakan.' },
        });
      }

      try {
        const { archive, zipFileName, cancel } = await deliveryService.streamGalleryZip(sessionId, token, {
          onFatalError: () => {
            if (!reply.raw.writableEnded) {
              reply.raw.destroy();
            }
          },
        });

        // Deteksi pemutusan koneksi klien saat streaming ZIP (reply.raw.writableEnded=false berarti terputus di tengah jalan)
        reply.raw.once('close', () => {
          if (!reply.raw.writableEnded) {
            cancel();
          }
        });

        reply.header('Content-Type', 'application/zip');
        reply.header('Content-Disposition', buildContentDisposition(zipFileName));
        reply.header('Cache-Control', 'no-store');
        reply.header('X-Accel-Buffering', 'no');

        return reply.send(archive);
      } catch (err: any) {
        if (err instanceof AppError) {
          return reply.status(err.statusCode).send({
            success: false,
            error: {
              code: err.code || 'ZIP_DOWNLOAD_FAILED',
              message: err.message || 'Gagal mengemas berkas ZIP galeri.',
            },
          });
        }
        throw err;
      }
    }
  );
}
