// minja-cloud/server/src/app.ts
// Fastify Cloud Application Instance — Minja Cloud VPS Platform

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from './config/env.js';
import { globalErrorHandler } from './middleware/error.middleware.js';
import { clearAllRateLimitTimers } from './middleware/rateLimit.middleware.js';
import { humanLogger } from './utils/humanLogger.js';

// Import All Routes
import { adminAuthRoutes } from './routes/admin-auth.routes.js';
import { sessionRoutes } from './routes/session.routes.js';
import { paymentRoutes } from './routes/payment.routes.js';
import { systemRoutes } from './routes/system.routes.js';
import { voucherRoutes } from './routes/voucher.routes.js';
import { deliveryRoutes } from './routes/delivery.routes.js';
import { settingsRoutes } from './routes/settings.routes.js';
import { ownerRoutes } from './routes/owner.routes.js';
import { kioskRoutes } from './routes/kiosk.routes.js';
import { partnerRoutes } from './routes/partner.routes.js';
import { operatorRoutes } from './routes/operator.routes.js';
import { realtimeRoutes } from './routes/realtime.routes.js';
import { DeliveryService } from './services/delivery.service.js';
import { realtimeHub, realtimeWebsocketErrorHandler } from './services/realtimeHub.service.js';

// Extend Fastify types
declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
  }
}

export async function buildCloudApp() {
  const env = loadEnv();

  const app = Fastify({
    bodyLimit: 4 * 1024 * 1024, // 4 MB cap (mencegah disk-fill DoS pada API metadata Cloud)
    trustProxy: ['127.0.0.1', '::1'], // Hanya percaya X-Forwarded-For dari reverse proxy lokal (Nginx)
    logger: false,
  });

  // Filter & log requests
  app.addHook('onResponse', (request, reply, done) => {
    const url = request.raw.url || '';
    if (
      url.includes('/health') ||
      url.includes('/status') ||
      url.startsWith('/storage/') ||
      url.startsWith('/assets/')
    ) {
      done();
      return;
    }

    if (reply.statusCode >= 400) {
      const safeLogUrl = url.replace(/([?&]token=)[^&]+/gi, '$1[REDACTED]');
      humanLogger.warn('VPS-API', `${request.method} ${safeLogUrl} -> Status ${reply.statusCode}`);
    }
    done();
  });

  // Initialize Prisma Client
  const prisma = new PrismaClient({
    log: ['warn', 'error'],
  });
  app.decorate('prisma', prisma);

  // Lifecycle hooks
  app.addHook('onReady', async () => {
    try {
      await prisma.$connect();
      humanLogger.database('Koneksi Database PostgreSQL VPS AKTIF');
    } catch (err: any) {
      humanLogger.database('Gagal terhubung ke database PostgreSQL VPS: ' + (err?.message || ''), false);
    }
  });

  let galleryCleanupTimer: NodeJS.Timeout | null = null;
  let galleryStartupCleanupTimer: NodeJS.Timeout | null = null;
  if (env.NODE_ENV !== 'test') {
    realtimeHub.start();
    const cleanupDeliveryService = new DeliveryService(prisma);
    const runCleanup = () => {
      cleanupDeliveryService
        .cleanupAllExpiredGalleries(50, 10)
        .then((res) => {
          if (res.expiredCount > 0 || res.r2DeletedObjects > 0) {
            humanLogger.info(
              'CLEANUP',
              `Pembersihan galeri 48 jam selesai: ${res.expiredCount} galeri, ${res.r2DeletedObjects} file R2 dihapus.`
            );
          }
        })
        .catch(() => {});
    };

    // Jalankan pembersihan awal 30 detik setelah startup + berkala setiap 3 jam (drain hingga 500 galeri/siklus)
    galleryStartupCleanupTimer = setTimeout(runCleanup, 30 * 1000);
    if (galleryStartupCleanupTimer.unref) galleryStartupCleanupTimer.unref();

    galleryCleanupTimer = setInterval(runCleanup, 3 * 3600 * 1000);
    if (galleryCleanupTimer.unref) galleryCleanupTimer.unref();
  }

  app.addHook('onClose', async () => {
    if (galleryStartupCleanupTimer) {
      clearTimeout(galleryStartupCleanupTimer);
      galleryStartupCleanupTimer = null;
    }
    if (galleryCleanupTimer) {
      clearInterval(galleryCleanupTimer);
      galleryCleanupTimer = null;
    }
    realtimeHub.stop();
    clearAllRateLimitTimers();
    try {
      await prisma.$disconnect();
    } catch {
      // ignore
    }
    humanLogger.database('Koneksi database PostgreSQL VPS terputus', false);
  });

  // Security & CORS: Aktifkan Helmet CSP eksplisit (script-src 'self' tanpa unsafe-inline/unsafe-eval)
  const extraMediaOrigins: string[] = [];
  for (const candidateUrl of [env.R2_PUBLIC_DOMAIN, env.S3_ENDPOINT]) {
    if (candidateUrl && candidateUrl.trim()) {
      try {
        const origin = new URL(candidateUrl.trim()).origin;
        if (origin && !extraMediaOrigins.includes(origin)) {
          extraMediaOrigins.push(origin);
        }
      } catch {
        // Abaikan URL env yang tidak valid
      }
    }
  }

  const devConnectOrigins =
    env.NODE_ENV !== 'production'
      ? ['http://localhost:*', 'http://127.0.0.1:*', 'ws://localhost:*', 'ws://127.0.0.1:*']
      : [];

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://*.minja.my.id',
          'https://*.r2.cloudflarestorage.com',
          'https://*.r2.dev',
          ...extraMediaOrigins,
        ],
        mediaSrc: [
          "'self'",
          'blob:',
          'https://*.minja.my.id',
          'https://*.r2.cloudflarestorage.com',
          'https://*.r2.dev',
          ...extraMediaOrigins,
        ],
        connectSrc: [
          "'self'",
          'https://*.minja.my.id',
          'wss://*.minja.my.id',
          'https://*.r2.cloudflarestorage.com',
          'https://*.r2.dev',
          ...extraMediaOrigins,
          ...devConnectOrigins,
        ],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        ...(env.NODE_ENV === 'production' ? {} : { upgradeInsecureRequests: null }),
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  const allowedDomains = new Set([
    'https://minja.my.id',
    'https://www.minja.my.id',
    'https://rich.minja.my.id',
    'https://gallery.minja.my.id',
    ...(process.env['CORS_ALLOWED_ORIGINS'] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ]);

  await app.register(cors, {
    origin: (origin, cb) => {
      // Klien non-browser (Electron kiosk, SSR, Vitest) tidak mengirim Origin
      if (!origin) return cb(null, true);
      if (allowedDomains.has(origin)) return cb(null, true);
      // Izinkan localhost/127.0.0.1 HANYA di luar production
      if (env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
        return cb(null, true);
      }
      // Penolakan CORS standar tanpa melempar HTTP 500 ke globalErrorHandler
      return cb(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Booth-Key', 'X-Cloud-Key'],
    credentials: true,
  });

  // Global Error Handler
  app.setErrorHandler(globalErrorHandler);

  // WebSocket Hub (7 Hard RAM Guardrails: maxPayload 64KB, perMessageDeflate disabled)
  // Cast plugin karena monorepo menghoist fastify 5.12.8 untuk @fastify/websocket sementara server memakai 5.12.7
  await app.register(websocket as any, {
    errorHandler: realtimeWebsocketErrorHandler,
    options: {
      maxPayload: 64 * 1024,
      perMessageDeflate: false,
    },
  });

  // Health check endpoint
  app.get('/health', async () => ({
    status: 'ok',
    service: 'minja-cloud-vps',
    timestamp: new Date().toISOString(),
  }));


  // Local storage for cached photos, thumbnails, and branding
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const storageDir = path.resolve(__dirname, '../storage');
  if (!fs.existsSync(storageDir)) {
    fs.mkdirSync(storageDir, { recursive: true });
  }

  await app.register(fastifyStatic, {
    root: storageDir,
    prefix: '/storage/',
    decorateReply: true,
    setHeaders: (res: any, pathName: string) => {
      res.header('Access-Control-Allow-Origin', '*');
      res.header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      // Sandbox ketat agar file di /storage/ tidak pernah bisa mengeksekusi script same-origin
      res.header('X-Content-Type-Options', 'nosniff');
      res.header('Content-Security-Policy', "default-src 'none'; sandbox");
      if (typeof pathName === 'string' && pathName.endsWith('.html')) {
        res.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else {
        res.header('Cache-Control', 'public, max-age=86400');
      }
    },
  });

  // Register All Route Modules
  await app.register(adminAuthRoutes);
  await app.register(sessionRoutes);
  await app.register(paymentRoutes);
  await app.register(systemRoutes);
  await app.register(voucherRoutes);
  await app.register(deliveryRoutes);
  await app.register(settingsRoutes);
  await app.register(ownerRoutes);
  await app.register(kioskRoutes);
  await app.register(partnerRoutes);
  await app.register(operatorRoutes);
  await app.register(realtimeRoutes);

  // Serve Frontend Portals SPA from dist if built
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    await app.register(fastifyStatic, {
      root: frontendDist,
      prefix: '/',
      decorateReply: false,
    });

    // Fallback GET/HEAD untuk Single Page Application (tolak method non-GET dan strip query string untuk /api?x & /storage?x)
    app.setNotFoundHandler((request, reply) => {
      const method = request.method.toUpperCase();
      const urlPath = (request.url || '/').split('?')[0];
      const accept = request.headers.accept || '';
      const isApiOrStorage =
        urlPath.startsWith('/api/') ||
        urlPath === '/api' ||
        urlPath.startsWith('/storage/') ||
        urlPath === '/storage';
      if ((method === 'GET' || method === 'HEAD') && !isApiOrStorage && accept.includes('text/html')) {
        return reply.sendFile('index.html', frontendDist);
      }
      reply.status(404).send({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Endpoint ${request.method} ${urlPath} tidak ditemukan di Minja Cloud.`,
        },
      });
    });
  }

  return app;
}

export const buildApp = buildCloudApp;
